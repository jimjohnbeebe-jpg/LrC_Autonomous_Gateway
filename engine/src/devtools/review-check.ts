// `npm run review:check` (GitHub issue #309 group 3): the steps; the CLI (review-check-cli.ts) makes the photos, connects
// and puts everything back. Report: docs\reports\phase11\REVIEW-309.md. Tools are called by name through TOOL_DEFS, as in
// library-check.ts. It asks nothing: what can be seen is measured from renders. Where Lightroom's behaviour is not known
// and either answer is safe, `detail` keeps it and no check depends on it.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { BridgeClient } from "../bridge/index.js";
import { CHART, LINES, brightness, leans } from "./develop-panels-chart.js";
import { call, step, type Json, type StepLog } from "./library-check.js";

/** `hills`, `twin`: the same raw imported twice; `rocks`: another raw; `scene`, `walls`: drawn JPEGs with no capture time. */
export type Photos = { hills: string; twin: string; rocks: string; scene: string; walls: string };
export type Check = StepLog & {
  photos: Photos;
  /** What every file name of this run starts with. */
  prefix: string;
  rocksName: string;
  outDir: string;
  client: Pick<BridgeClient, "request">;
  render: (uuid: string, label: string) => Promise<Buffer>;
};

const obj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const uuidsOf = (l: Json[]): unknown[] => l.map((p) => p["uuid"]);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const FRAME = [0, 0, 1, 1] as const;

export const SCENE = { width: 1800, height: 1200, degrees: 2, dust: [[0.2, 0.15], [0.5, 0.25], [0.8, 0.2]] } as const;

/** A light sky with three dark spots over dark ground; the horizon falls SCENE.degrees to the right. */
export function scene(): Promise<Buffer> {
  const { width: w, height: h, degrees, dust } = SCENE;
  const drop = (w * Math.tan((degrees * Math.PI) / 180)) / 2;
  const spots = dust.map(([x, y]) => `<circle cx="${x * w}" cy="${y * h}" r="10" fill="#7890b0"/>`).join("");
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#b8d0f0"/>${spots}<path d="M0 ${h / 2 - drop}L${w} ${h / 2 + drop}V${h}H0Z" fill="#304028"/></svg>`))
    .jpeg({ quality: 95 })
    .toBuffer();
}

/** Two dark walls that lean towards each other: develop-panels-chart.ts's red and blue line, on white, where both stand out in brightness. */
export function walls(): Promise<Buffer> {
  const { width: w, height: h } = CHART;
  const line = ({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }, colour: string) => `<line x1="${x1 * w}" y1="${y1 * h}" x2="${x2 * w}" y2="${y2 * h}" stroke="${colour}" stroke-width="12"/>`;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#fff"/>${line(LINES.red, "#f00")}${line(LINES.blue, "#00f")}</svg>`))
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

const exposure = async (c: Check, uuid: string): Promise<unknown> => (await c.client.request("get_settings", { photo_uuid: uuid })).settings["Exposure2012"];
/** Every photo of this run in the catalog, virtual copies too. */
const inCatalog = async (c: Check): Promise<string[]> =>
  (uuidsOf(list((await call(c.tools, "lr_search_photos", { filename: c.prefix, limit: 100 }))["photos"])) as string[]).sort();
const snapshots = async (c: Check, uuid: string): Promise<number> => list((await call(c.tools, "lr_list_snapshots", { uuid }))["snapshots"]).length;

async function duplicates(c: Check): Promise<void> {
  const { hills, twin, rocks, scene: drawn } = c.photos;
  await step(c, "lr_find_duplicates", async () => {
    const j = await call(c.tools, "lr_find_duplicates", { uuids: [hills, rocks, drawn, twin] });
    const groups = list(j["groups"]);
    const undated = list(j["failed"]).find((f) => f["uuid"] === drawn);
    return {
      checks: { "one group": groups.length === 1, "the two of the same picture in it": same(uuidsOf(list(groups[0]?.["photos"])).sort(), [hills, twin].sort()), "the rocks alone": list(j["ungrouped"]).includes(rocks as never), "the JPEG without a capture time said so": undated?.["code"] === "NO_CAPTURE_TIME" },
      detail: j,
    };
  });
  await step(c, "lr_get_contact_sheet with a keeper", async () => {
    const j = await call(c.tools, "lr_get_contact_sheet", { uuids: [hills, twin, rocks], keepers: [twin] });
    return { checks: { "three shown": list(j["cells"]).length === 3, "only the keeper marked": same(uuidsOf(list(j["cells"]).filter((x) => x["keeper"] === true)), [twin]) }, detail: j };
  });
}

async function corrections(c: Check): Promise<void> {
  const { scene: drawn, walls: leaning } = c.photos;
  const look = (uuid: string) => call(c.tools, "lr_suggest_corrections", { uuid });
  let crop: Json = {};
  await step(c, "lr_suggest_corrections finds the dust and the horizon", async () => {
    const j = await look(drawn);
    const horizon = obj(j["horizon"]);
    crop = obj(horizon["lr_crop"]);
    const dust = list(j["dust"]);
    const at = ([x, y]: readonly [number, number]) => dust.some((d) => Math.hypot((d["x"] as number) - x, (d["y"] as number) - y) < 0.02);
    return { checks: { "all three spots": SCENE.dust.every(at), "nothing else": dust.length === 3, "the horizon's angle": Math.abs((horizon["degrees"] as number) - SCENE.degrees) < 0.3, "a crop to pass on": crop["box"] !== undefined }, detail: j };
  });
  await step(c, "its lr_crop levels the horizon in Lightroom", async () => {
    await c.client.request("select_photo", { uuid: drawn, in_develop: true }, { timeoutMs: 60_000 });
    const begun = await call(c.tools, "lr_begin_session", { max_passes: 2, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const session_id = begun["session_id"];
    const cropped = await call(c.tools, "lr_crop", { session_id, rationale: "review:check", return_image: "none", ...crop });
    const ended = await call(c.tools, "lr_end_session", { session_id, outcome: "accept" });
    await c.render(drawn, "scene-levelled");
    const j = await look(drawn);
    const left = j["horizon"] === null ? 0 : obj(j["horizon"])["degrees"];
    return { checks: { "the crop was taken": cropped["ok"] === true, "the session ended": ended["ok"] === true, "level now": typeof left === "number" && Math.abs(left) < 0.3 }, detail: { begun, cropped, ended, after: j } };
  });
  await step(c, "its guides straighten the leaning lines in Lightroom", async () => {
    const start = await leans(await c.render(leaning, "walls-start"));
    const j = await look(leaning);
    const args = obj(obj(j["verticals"])["lr_set_upright_guides"]);
    const set = args["guides"] === undefined ? {} : await call(c.tools, "lr_set_upright_guides", { uuid: leaning, ...args });
    const now = await leans(await c.render(leaning, "walls-straight"));
    const straight = (v: number | null) => v !== null && Math.abs(v) < 0.6;
    return { checks: { "guides to pass on": list(args["guides"]).length === 2, set: list(set["photos"])[0]?.["status"] === "set", "both lines straight": straight(now.red) && straight(now.blue) }, detail: { start, j, set, now } };
  });
}

async function compare(c: Check): Promise<void> {
  const { hills, rocks } = c.photos;
  const variants = [{ label: "Brighter", settings: { Exposure2012: 1 } }, { label: "Darker", settings: { Exposure2012: -1 } }];
  await step(c, "a virtual copy is found by its copy name at once", async () => {
    const copy_name = `AVG compare check ${c.prefix}`;
    const made = await c.client.request("copy_photo", { photo_uuid: rocks, copy_name }, { timeoutMs: 60_000 });
    const uuid = made.copy?.uuid;
    const start = performance.now();
    const found = await c.client.request("search_photos", { criteria: [{ combine: "union", entries: [{ criteria: "copyname", operation: "all", value: copy_name }] }], offset: 0, limit: 50 }, { timeoutMs: 60_000 });
    const ms = Math.round(performance.now() - start);
    const removed = uuid === undefined ? null : await call(c.tools, "lr_remove_photos", { uuids: [uuid], confirm: true });
    return { checks: { made: made.status === "copied", found: found.photos.some((p) => p.uuid === uuid && p.copy_name === copy_name && p.is_virtual_copy === true), "removed again": removed?.["status"] === "removed" }, detail: { made, found, ms, removed } };
  });
  await step(c, "lr_compare_edits, two variants and a reference", async () => {
    const jpeg = await c.render(rocks, "reference");
    const [before, shots, value] = [await inCatalog(c), await snapshots(c, hills), await exposure(c, hills)];
    const j = await call(c.tools, "lr_compare_edits", { uuid: hills, variants, reference_path: path.join(c.outDir, "reference.jpg") });
    const rows = list(j["variants"]);
    return {
      checks: {
        "both compared": same(rows.map((r) => r["status"]), ["compared", "compared"]),
        "nothing left behind": j["left_behind"] === undefined && same(await inCatalog(c), before),
        "two copies removed": list(j["copies_removed"]).length === 2,
        "the photo as it was": (await exposure(c, hills)) === value,
        "no snapshot left on the photo": (await snapshots(c, hills)) === shots,
        "the reference shown": obj(j["reference"])["cell"] === 4,
        "the selection put back": j["selection_restored"] === true,
      },
      detail: { mean_brightness_of_reference: await brightness(jpeg, FRAME), j },
    };
  });
  await step(c, "lr_compare_edits of a virtual copy leaves nothing behind", async () => {
    const made = await call(c.tools, "lr_create_virtual_copies", { uuids: [hills], copy_name: "AVG review check" });
    const copy = list(made["photos"])[0]?.["copy_uuid"] as string;
    await call(c.tools, "lr_set_develop_settings", { uuids: [copy], settings: { Exposure2012: 0.7 } });
    const before = await inCatalog(c);
    const j = await call(c.tools, "lr_compare_edits", { uuid: copy, variants: variants.slice(0, 1) });
    // Whether the new copy takes this copy's settings or its master's is what `status` tells: compared, or COPY_DIFFERS.
    return { checks: { "nothing left behind": j["left_behind"] === undefined && same(await inCatalog(c), before), "compared, or refused as another edit": ["compared", "failed"].includes(String(list(j["variants"])[0]?.["status"])) }, detail: { made, j } };
  });
}

async function batch(c: Check): Promise<void> {
  const { hills, twin, rocks } = c.photos;
  const set = (args: Json) => call(c.tools, "lr_set_develop_settings", args);
  await step(c, "lr_set_develop_settings: dry run, then what was approved", async () => {
    const items = [hills, twin, rocks].map((uuid, i) => ({ uuid, settings: { Exposure2012: 0.3 + i / 10 } }));
    const start = [await exposure(c, hills), await exposure(c, twin), await exposure(c, rocks)];
    const dry = await set({ items, dry_run: true });
    const after = [await exposure(c, hills), await exposure(c, twin), await exposure(c, rocks)];
    await set({ uuids: [twin], settings: { Exposure2012: -0.5 } }); // the photo changed after the dry run
    const applied = await set({ proposal_id: dry["proposal_id"], confirm: true });
    const now = [await exposure(c, hills), await exposure(c, twin), await exposure(c, rocks)];
    const again = await set({ proposal_id: dry["proposal_id"], confirm: true });
    const status = (uuid: string) => list(applied["photos"]).find((p) => p["uuid"] === uuid)?.["status"];
    const near = (a: unknown, b: number) => typeof a === "number" && Math.abs(a - b) < 0.001;
    return {
      checks: { "three changes shown": list(dry["changes"]).length === 3, "the dry run wrote nothing": same(start, after), "two written": status(hills) === "set" && status(rocks) === "set", "the changed one skipped": status(twin) === "changed_since", "the values in Lightroom": near(now[0], 0.3) && near(now[1], -0.5) && near(now[2], 0.5), "a second use refused": again["code"] === "PROPOSAL_UNKNOWN" },
      detail: { start, dry, applied, now, again },
    };
  });
}

async function delivery(c: Check): Promise<void> {
  const { hills, rocks } = c.photos;
  await step(c, "lr_list_export_presets, and an export with one", async () => {
    const j = await call(c.tools, "lr_list_export_presets", {});
    const preset = list(j["presets"]).find((p) => p["usable"] === true && ["jpeg", "tiff", "png"].includes(String(obj(p["export_args"])["format"])));
    const folder = path.join(c.outDir, "export");
    const out = preset ? await call(c.tools, "lr_export_photos", { ...obj(preset["export_args"]), uuids: [hills], folder }) : null;
    const files = existsSync(folder) ? readdirSync(folder) : [];
    return { checks: { "presets listed": (j["count"] as number) > 0, "one is usable": preset !== undefined, "one file written with its settings": files.length === 1 }, detail: { count: j["count"], usable: j["usable"], folders: j["folders"], notes: j["notes"], preset, out, files } };
  });
  await step(c, "lr_get_publish_status", async () => {
    const services = await call(c.tools, "lr_get_publish_status", {});
    const seen: Json[] = [];
    for (const s of list(services["services"]).slice(0, 5)) {
      const collections = await call(c.tools, "lr_get_publish_status", { service_id: s["service_id"] });
      const one = list(collections["collections"])[0];
      seen.push({ service: s, collections, photos: one ? await call(c.tools, "lr_get_publish_status", { service_id: s["service_id"], collection_id: one["collection_id"], limit: 5 }) : null });
    }
    const refused = [services, ...seen.flatMap((s) => [obj(s["collections"]), obj(s["photos"])])].some((j) => j["code"] !== undefined);
    return { checks: { answered: Array.isArray(services["services"]), "no call refused": !refused }, detail: { services, seen } };
  });
  await step(c, "lr_search_photos by a client's JPEG name", async () => {
    const jpg = c.rocksName.replace(/\.nef$/i, ".jpg");
    const strict = obj((await call(c.tools, "lr_search_photos", { file_names: [jpg] }))["by_name"]);
    const loose = obj((await call(c.tools, "lr_search_photos", { file_names: [jpg], ignore_extension: true }))["by_name"]);
    return { checks: { "not found as written": same(strict["missing"], [jpg]), "the raw found": obj(loose["resolved"])[jpg] === rocks }, detail: { strict, loose } };
  });
}

/** Every group runs whether the one before worked or not. */
export async function runSteps(c: Check): Promise<void> {
  for (const group of [duplicates, corrections, compare, batch, delivery]) {
    await group(c).catch((err: unknown) => c.steps.push({ step: `${group.name} stopped`, ok: false, ms: 0, detail: String(err) }));
  }
}
