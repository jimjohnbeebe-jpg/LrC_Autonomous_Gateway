// `npm run import-files:check` (GitHub issues #411 and #353) in Lightroom: a raw and its sidecars through a copying import
// and through exports of originals, then a metadata and a Develop preset at import, and whether an import computes a
// preset's AI masks. The steps; the command line is import-files-check-cli.ts. Nothing is asked. What Lightroom does that
// no page says (the .acr on export, the strength of a preset, the AI masks) is recorded, not judged.
// Report: docs\reports\phase11\IMPORT-FILES-411-353.md.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { BridgeClient } from "../bridge/index.js";
import { TEXT_FIELDS } from "../library/index.js";
import { aiStatusOf } from "../mcp/ai-status.js";
import type { Tools } from "../mcp/index.js";
import type { ParamMap } from "../params/index.js";
import { components, computed, IMAGE, M, readTable, WHAT } from "../params/mask-table.js";
import { call, PRESET, step, type Json, type StepLog } from "./library-check.js";
import { choosePresets, PLAIN_SLIDER } from "./smallitems-check.js";

/** Copied from fixtures: MASKS with its .xmp (AI masks in it) and .acr, the other two as they left the camera. */
export const MASKS = "20260906-_OZ80005";
export const PLAIN = ["20260907-_OZ80093", "20260907-_OZ80099"] as const;
export const SOURCES = [`${MASKS}.NEF`, `${MASKS}.xmp`, `${MASKS}.acr`, ...PLAIN.map((p) => `${p}.NEF`)];

/** `dir`: an empty folder of this run's; `run`: how the names of its photos start; `waitMs`: how long the AI masks get. */
export type Deps = StepLog & { client: BridgeClient; map: ParamMap; fixtures: string; dir: string; run: string; waitMs?: number };

const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const names = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);
const stem = (f: string): string => path.basename(f, path.extname(f));
/** The files of a folder by their name without extension: { "a": [".acr", ".nef"] }. */
export function byStem(files: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const f of files) (out[stem(f)] ??= []).push(path.extname(f).toLowerCase());
  for (const group of Object.values(out)) group.sort();
  return out;
}
const sdkOf = async (d: Deps, uuid: string): Promise<Json> => (await d.client.request("get_settings", { photo_uuid: uuid })).settings;
/** The digest of each AI part ("" when Lightroom has not computed it). */
export const digestsIn = (sdk: Json): string[] => readTable(sdk).flatMap(components).filter((m) => m[M.what] === WHAT.image).map((m) => (computed(m) ? String(m[IMAGE.digest]) : ""));

/** The photo as Lightroom exports it now. */
async function shot(d: Deps, uuid: string, name: string): Promise<Buffer> {
  const folder = path.join(d.dir, "shots", name);
  mkdirSync(folder, { recursive: true });
  const j = await call(d.tools, "lr_export_photos", { uuids: [uuid], folder, format: "jpeg", long_edge: 800 });
  const file = names(folder)[0];
  if (file === undefined) throw new Error(`no export for ${name}: ${JSON.stringify(j).slice(0, 300)}`);
  return readFileSync(path.join(folder, file));
}
/** The mean difference of two pictures, 0 to 255. */
export async function difference(a: Buffer, b: Buffer): Promise<number> {
  const raw = (x: Buffer) => sharp(x).resize(400, 400, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const [p, q] = [await raw(a), await raw(b)];
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += Math.abs((p[i] as number) - (q[i] as number));
  return Math.round((sum / p.length) * 100) / 100;
}

/** At least this much apart is another picture [inference: two exports of one photo differ by less]. */
const SEEN = 0.5;
/**
 * Whether the import computed a preset's AI masks. `digests`: before anything was exported; `effect`: the updated photo
 * against one without the preset; `moved`: the update's own change; `exported`: the digests after the first export, which
 * may compute the masks itself. Only where these agree is it yes or no.
 */
export function aiAnswer(digests: readonly string[], effect: number, moved: number, exported: readonly string[] = []): "yes" | "no" | "unclear" {
  if (digests.length === 0 || effect < SEEN) return "unclear";
  if (digests.every((x) => x !== "") && moved < SEEN) return "yes";
  const later = moved >= SEEN || (exported.length > 0 && exported.every((x) => x !== ""));
  return digests.every((x) => x === "") && later ? "no" : "unclear";
}

const importedAs = (j: Json, end: string): string => {
  const uuid = rows(j["imported"]).find((p) => String(p["path"]).endsWith(end))?.["uuid"];
  if (typeof uuid !== "string") throw new Error(`${end} was not imported: ${JSON.stringify(j).slice(0, 500)}`);
  return uuid;
};
const put = (d: Deps, folder: string, files: ReadonlyArray<readonly [string, string]>): string => {
  const dir = path.join(d.dir, folder);
  mkdirSync(dir, { recursive: true });
  for (const [from, to] of files) copyFileSync(path.join(d.fixtures, from), path.join(dir, d.run + to));
  return dir;
};

async function sidecars(d: Deps): Promise<void> {
  let raw = "";
  await step(d, "#411: an import with copy_to brings the raw's .xmp and .acr", async () => {
    // -b is the same photo without its .acr, to see what the .acr holds.
    const card = put(d, "card", [...[".NEF", ".xmp", ".acr"].map((e) => [MASKS + e, `-a${e}`] as const), ...[".NEF", ".xmp"].map((e) => [MASKS + e, `-b${e}`] as const)]);
    const copies = path.join(d.dir, "copies");
    const dry = await call(d.tools, "lr_import_photos", { source: card, copy_to: copies, dry_run: true });
    const wroteNothing = !existsSync(copies);
    const j = await call(d.tools, "lr_import_photos", { source: card, copy_to: copies });
    const here = names(copies);
    raw = importedAs(j, "-a.NEF");
    const without = importedAs(j, "-b.NEF");
    const [a, b] = [digestsIn(await sdkOf(d, raw)), digestsIn(await sdkOf(d, without))];
    const [status, statusB] = [await aiStatusOf(d.client, raw), await aiStatusOf(d.client, without)];
    const apart = await difference(await shot(d, raw, "with-acr"), await shot(d, without, "without-acr"));
    d.say(`  The same photo without its .acr: ${apart} of 255 apart; AI masks to update: ${String(statusB?.needs_update)} (with it: ${String(status?.needs_update)})`);
    return {
      checks: {
        "the dry run names both sidecars": rows(dry["planned"]).some((p) => same((p["sidecars"] as string[] | undefined)?.map((s) => path.extname(s).toLowerCase()).sort(), [".acr", ".xmp"])),
        "the dry run copied nothing": wroteNothing,
        "raw, .xmp and .acr were copied": same(byStem(here), { [`${d.run}-a`]: [".acr", ".nef", ".xmp"], [`${d.run}-b`]: [".nef", ".xmp"] }),
        "its AI masks came with it": a.length > 0 && a.every((x) => x !== ""),
      },
      detail: { dry, imported: j, files: here, digests: { with_acr: a, without_acr: b }, ai_status: { with_acr: status, without_acr: statusB }, difference: apart },
    };
  });
  await step(d, "#411: an original exported four times keeps its files together", async () => {
    const folder = path.join(d.dir, "originals");
    mkdirSync(folder);
    const answers: Json[] = [];
    const seen: Array<Record<string, string[]>> = [];
    for (const on_existing of ["rename", "rename", "skip", "overwrite"]) {
      answers.push(await call(d.tools, "lr_export_photos", { uuids: [raw], folder, format: "original", on_existing }));
      seen.push(byStem(names(folder)));
    }
    const [once, twice, skipped, over] = seen as [Record<string, string[]>, Record<string, string[]>, Record<string, string[]>, Record<string, string[]>];
    const group = Object.values(once)[0] ?? [];
    d.say(`  Lightroom writes an original with: ${group.join(" ")}`);
    return {
      checks: {
        "Lightroom wrote a raw with a sidecar": Object.keys(once).length === 1 && group.length > 1,
        "the second one has one new name for all its files": Object.keys(twice).length === 2 && Object.values(twice).every((g) => same(g, group)),
        "skip and overwrite add no file": same(skipped, twice) && same(over, twice),
      },
      detail: { files: seen, answers },
    };
  });
}

type Preset = { uuid: string; name: string };
/**
 * A preset of Lightroom's with AI masks: a sky one first. On the photo of this step Lightroom masks a sky [handle:
 * docs\reports\phase11\DEVELOP-WRITE-394.md, case "sky"] and found no subject [handle: IMPORT-FILES-411-353.md, run 1].
 */
export async function aiPreset(d: Pick<Deps, "tools">): Promise<Preset | undefined> {
  const listed = await call(d.tools, "lr_list_presets", { scope: "lightroom", limit: 500 });
  const all = rows(listed["folders"]).flatMap((f) => rows(f["presets"]).map((p) => ({ uuid: String(p["uuid"]), name: String(p["name"]), text: `${String(f["folder"] ?? f["name"])} ${String(p["name"])}` })));
  const sky = (p: { text: string }) => (/\bsky\b/i.test(p.text) ? 0 : 1);
  for (const p of all.filter((x) => /adaptive|\bsky\b/i.test(x.text)).sort((a, b) => sky(a) - sky(b)).slice(0, 12)) {
    if ((await call(d.tools, "lr_get_preset", { preset_uuid: p.uuid }))["ai_masks"] === true) return p;
  }
  return undefined;
}
/** A metadata preset an import can take and whose text shows: PRESET first. */
async function metadataPreset(d: Deps): Promise<{ name: string; id: string; fields: Json } | undefined> {
  const all = rows((await call(d.tools, "lr_list_presets", { kind: "metadata" }))["presets"]).map((p) => ({ name: String(p["name"]), id: String(p["id"]), fields: Object.fromEntries(Object.entries(obj(p["fields"])).filter(([k, v]) => (TEXT_FIELDS as string[]).includes(k) && typeof v === "string" && v !== "")) }));
  const fit = all.filter((p) => Object.keys(p.fields).length > 0 && !/[\\/]/.test(p.id));
  return fit.find((p) => p.name === PRESET) ?? fit[0];
}

async function presets(d: Deps): Promise<void> {
  const card = put(d, "card2", [[`${PLAIN[0]}.NEF`, "-c1.NEF"], [`${PLAIN[0]}.NEF`, "-c2.NEF"], [`${PLAIN[1]}.NEF`, "-c3.NEF"]]);
  const copies = path.join(d.dir, "copies2");
  const [plain, other] = await choosePresets(d.tools);
  const meta = await metadataPreset(d);
  await step(d, "#353: an unknown preset is refused, a dry run names both", async () => {
    const base = { source: card, copy_to: copies };
    const refused = [await call(d.tools, "lr_import_photos", { ...base, develop_preset: `${d.run} none` }), await call(d.tools, "lr_import_photos", { ...base, metadata_preset: `${d.run} none` })];
    const dry = await call(d.tools, "lr_import_photos", { ...base, metadata_preset: meta?.name, develop_preset: plain?.uuid, dry_run: true });
    return {
      checks: { "two Develop presets of Lightroom's were found": plain !== undefined && other !== undefined, "a metadata preset with text was found": meta !== undefined, "both refused": refused.every((r) => r["code"] === "PRESET_NOT_FOUND"), "the dry run names both": obj(dry["develop_preset"])["uuid"] === plain?.uuid && obj(dry["metadata_preset"])["id"] === meta?.id, "nothing was copied": !existsSync(copies) },
      detail: { plain, other, meta, refused, dry },
    };
  });
  if (!plain || !other || !meta) return; // the step above says which
  await step(d, "#353: both presets on three photos, with copies, a stack and a second call", async () => {
    const args = { source: card, copy_to: copies, stack_gap_seconds: 1, metadata_preset: meta.id, develop_preset: plain.uuid };
    let ticks = 0;
    const one = (await d.tools.importPhotos(args, { now: () => (ticks += 10), ms: 5 })).json; // its time is over after the first group
    const two = await call(d.tools, "lr_import_photos", { ...args, resume_after: one["resume_after"] });
    const uuids = [importedAs(one, "-c1.NEF"), importedAs(one, "-c2.NEF"), importedAs(two, "-c3.NEF")];
    const wanted = Object.entries(obj((await call(d.tools, "lr_get_preset", { preset_uuid: plain.uuid }))["settings"])).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] !== 0);
    const settings = async () => Promise.all(uuids.map(async (u) => d.map.fromSdk(await sdkOf(d, u)).settings as Json));
    const got = await settings();
    const asSaved = got.map((s) => wanted.filter(([k, v]) => Math.abs(Number(s[k]) - v) > 0.01).map(([k, v]) => ({ setting: k, preset: v, photo: s[k] })));
    const text = rows((await call(d.tools, "lr_get_metadata", { uuids }))["photos"]);
    const again = await call(d.tools, "lr_import_photos", { source: copies, develop_preset: other.uuid });
    d.say(`  "${plain.name}" at import: ${asSaved.every((x) => x.length === 0) ? "as saved" : "NOT as saved"}`);
    return {
      checks: {
        "the first call stopped before the third photo": rows(one["imported"]).length === 2 && one["not_yet"] === 1,
        "the first two are a stack": obj(rows(one["imported"])[1]?.["stack"])["count"] === 2,
        "the Develop preset is on all three": got.every((s) => wanted.filter(([k]) => PLAIN_SLIDER.test(k)).every(([k, v]) => Math.sign(Number(s[k])) === Math.sign(v))), // 0 on a photo without it
        "the metadata preset is on all three": text.length === 3 && text.every((p) => Object.entries(meta.fields).every(([k, v]) => p[k] === v)),
        "a photo in the catalog keeps its settings": rows(again["already_in_catalog"]).length === 3 && same(await settings(), got),
      },
      detail: { preset: plain, metadata_preset: meta, one, two, not_as_saved: asSaved, text, again },
    };
  });
}

async function aiMasks(d: Deps): Promise<void> {
  await step(d, "#353: a Develop preset with AI masks at import", async () => {
    const preset = await aiPreset(d);
    if (!preset) return { checks: { "Lightroom has a preset with AI masks": false }, detail: null };
    const bare = importedAs(await call(d.tools, "lr_import_photos", { source: put(d, "bare", [[`${MASKS}.NEF`, "-e.NEF"]]) }), "-e.NEF");
    const source = put(d, "ai", [[`${MASKS}.NEF`, "-f.NEF"]]);
    const start = performance.now();
    const j = await call(d.tools, "lr_import_photos", { source, develop_preset: preset.uuid });
    const import_ms = Math.round(performance.now() - start);
    const uuid = importedAs(j, "-f.NEF");
    const read = async () => ({ ms: Math.round(performance.now() - start), digests: digestsIn(await sdkOf(d, uuid)), status: await aiStatusOf(d.client, uuid) });
    // Only read here: an export might make Lightroom compute the masks itself.
    const reads = [await read()];
    while (performance.now() - start < (d.waitMs ?? 60_000) && !reads.at(-1)?.digests.every((x) => x !== "")) {
      await new Promise((done) => setTimeout(done, 2000));
      reads.push(await read());
    }
    const waited = reads.at(-1)?.digests ?? [];
    const before = await shot(d, uuid, "ai-before-update");
    const exported = await read();
    const updated = await call(d.tools, "lr_update_ai_settings", { uuids: [uuid] });
    const after = await shot(d, uuid, "ai-after-update");
    const effect = await difference(after, await shot(d, bare, "ai-without-preset"));
    const moved = await difference(before, after);
    const answer = aiAnswer(waited, effect, moved, exported.digests);
    d.say(`  AI masks of "${preset.name}" computed by the import: ${answer.toUpperCase()}`);
    return {
      checks: { imported: rows(j["imported"]).length === 1, "the preset's masks are on the photo": waited.length > 0, "the answer is yes or no": answer !== "unclear" },
      detail: { preset, answer, import_ms, reads, after_export: exported, after_update: await read(), updated, difference: { preset_and_none: effect, before_and_after_update: moved } },
    };
  });
}

/** Every part runs whether the one before worked or not. */
export async function runImportFiles(d: Deps): Promise<void> {
  for (const part of [sidecars, presets, aiMasks]) {
    await part(d).catch((err: unknown) => d.steps.push({ step: `${part.name} stopped`, ok: false, ms: 0, detail: String(err) }));
  }
}
