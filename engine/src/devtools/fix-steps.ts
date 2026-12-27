// The steps of `npm run audit:check -- --fixes` (GitHub issues #325, #327 to #329 and #331 to #335), on the check's own
// photos; the CLI (audit-check-cli.ts) makes them and puts everything back. Report: docs\reports\phase11\FIXES-2026-12.md.
// The B&W, slider and export steps come first: they are what no Lightroom run had tried before.

import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { dHash, hashDistance } from "../metrics/index.js";
import { call, step, type Json, type StepLog } from "./library-check.js";
import type { Photos } from "./audit-check.js";

export type FixCheck = StepLog & { photos: Photos; /** Where the exports go. */ outDir: string; /** The folder `one` is in. */ folder: string; run: string; /** `cached`: Lightroom's own cached preview, not the exact export. */ render: (uuid: string, label: string, cached?: boolean) => Promise<Buffer>; /** How long the cached previews get to catch up. */ settleMs?: number };

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const first = (j: Json): Json => list(j["photos"])[0] ?? {};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** How much color a render has: the mean gap between a pixel's highest and lowest channel, 0-255; 0 is grey. */
export async function colour(jpeg: Buffer): Promise<number> {
  const px = await sharp(jpeg).resize(64, 64, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
  let sum = 0;
  for (let i = 0; i < px.length; i += 3) sum += Math.max(px[i]!, px[i + 1]!, px[i + 2]!) - Math.min(px[i]!, px[i + 1]!, px[i + 2]!);
  return Math.round((sum / (px.length / 3)) * 10) / 10;
}
/** JPEG noise stays under this, any color photo of the check is well over it [inference]. */
const GREY = 2;

/** Whether an image file names a GPS position, in its EXIF (a GPS IFD with a latitude) or its XMP. */
export async function hasPosition(file: string): Promise<boolean> {
  const { exif, xmp } = await sharp(file).metadata();
  if (xmp?.includes("GPSLatitude")) return true;
  if (!exif) return false;
  const b = exif.subarray(exif.toString("latin1", 0, 4) === "Exif" ? 6 : 0);
  const le = b.toString("latin1", 0, 2) === "II";
  const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const entry = (ifd: number, tag: number) => Array.from({ length: u16(ifd) }, (_, i) => ifd + 2 + i * 12).find((e) => u16(e) === tag);
  const gps = entry(u32(4), 0x8825);
  return gps !== undefined && entry(u32(gps + 8), 2) !== undefined;
}

async function blackAndWhite(c: FixCheck): Promise<void> {
  const { one, sameA } = c.photos;
  const set = (uuid: string, on: boolean) => call(c.tools, "lr_set_develop_settings", { uuids: [uuid], settings: { ConvertToGrayscale: on } });
  const off = async () => obj((await call(c.tools, "lr_get_develop_range", { uuid: one }))["not_on_this_photo"]);
  await step(c, "#332, #333: a raw goes black and white, its sliders change with it, and it comes back", async () => {
    const start = await colour(await c.render(one, "raw-start"));
    const on = await set(one, true);
    const grey = await colour(await c.render(one, "raw-bw"));
    const sliders = await off();
    const refused = await set(one, false);
    const back = await call(c.tools, "lr_apply_snapshot", { uuid: one, snapshot_id: obj(first(on)["snapshot"])["id"], confirm: true });
    const end = await colour(await c.render(one, "raw-back"));
    const slidersBack = await off();
    const names = (o: Json) => (Array.isArray(o["sliders"]) ? (o["sliders"] as string[]) : []);
    return {
      checks: {
        "in color at the start": start > GREY, "Lightroom took it": first(on)["status"] === "set", "the picture is grey": grey <= GREY,
        "color sliders listed apart when grey": names(sliders).includes("vibrance") && !names(sliders).some((n) => n.startsWith("bw.")),
        "turning it off is refused": String(list(refused["failed"])[0]?.["message"]).includes("monochrome"), "in color again from the snapshot": Math.abs(end - start) < 1,
        "B&W sliders listed apart in color": names(slidersBack).length > 0 && names(slidersBack).every((n) => n.startsWith("bw.")),
      },
      detail: { colour: { start, grey, end }, on, sliders, refused, back, slidersBack },
    };
  });
  await step(c, "#332: a JPEG goes black and white and back with the switch alone", async () => {
    const start = await colour(await c.render(sameA, "jpeg-start"));
    const on = await set(sameA, true);
    const grey = await colour(await c.render(sameA, "jpeg-bw"));
    const back = await set(sameA, false);
    const end = await colour(await c.render(sameA, "jpeg-back"));
    return { checks: { "in color at the start": start > GREY, grey: grey <= GREY, "in color again": Math.abs(end - start) < 1 }, detail: { colour: { start, grey, end }, on, back } };
  });
}

async function files(c: FixCheck): Promise<void> {
  const { one } = c.photos;
  await step(c, "#327: an export keeps the position with remove_location false, and leaves it out with true", async () => {
    const gps = await call(c.tools, "lr_set_gps", { uuids: [one], position: { latitude: 47.6, longitude: -122.3 } });
    const make = async (sub: string, more: Json) => {
      const j = await call(c.tools, "lr_export_photos", { uuids: [one], folder: path.join(c.outDir, sub), format: "jpeg", long_edge: 400, ...more });
      const file = String(list(list(j["exported"])[0]?.["files"])[0]?.["file"] ?? "");
      return { j, found: existsSync(file), position: existsSync(file) ? await hasPosition(file) : null };
    };
    const unset = await make("not-said", {});
    const kept = await make("with-position", { remove_location: false });
    const removed = await make("without-position", { remove_location: true });
    return { checks: { "all files written": unset.found && kept.found && removed.found, "left out unless told otherwise": unset.position === false, "false keeps it": kept.position === true, "true leaves it out": removed.position === false }, detail: { gps, unset, kept, removed } };
  });
  await step(c, "#329: the audit and the Smart Preview list name each photo's folder", async () => {
    let j = await call(c.tools, "lr_audit_catalog", { checks: ["gps", "duplicate_name"] });
    for (let i = 0; j["complete"] === false && i < 200; i++) j = await call(c.tools, "lr_audit_catalog", { audit_id: j["audit_id"] });
    const shown = obj((await call(c.tools, "lr_audit_catalog", { audit_id: j["audit_id"], show: "gps", limit: 200 }))["shown"]);
    const mine = list(shown["photos"]).find((p) => p["uuid"] === one);
    const smart = first(await call(c.tools, "lr_smart_previews", { uuids: [one], action: "status" }));
    const here = (p: unknown) => path.dirname(String(p)).toLowerCase() === c.folder.toLowerCase();
    return { checks: { "audit path": here(mine?.["path"]), "folders counted": list(shown["folders"]).length > 0, "Smart Preview path": here(smart["path"]) }, detail: { mine, folders: list(shown["folders"]).length, smart } };
  });
}

async function keywords(c: FixCheck): Promise<void> {
  const { one, sameA } = c.photos;
  const names = [1, 2, 3].map((n) => `AVG${c.run} ${n}`);
  const [a, b, d] = names as [string, string, string];
  const set = (uuids: string[], args: Json) => call(c.tools, "lr_set_keywords", { uuids, ...args });
  const after = (j: Json) => list(j["photos"]).map((p) => [...((p["after"] as string[] | undefined) ?? [])].sort());
  await step(c, "#331: keywords replaced and cleared in one write a photo", async () => {
    const start = [await set([one], { add: [a, b] }), await set([sameA], { add: [b] })];
    const unconfirmed = await set([one], { add: [d], replace: true });
    const swapped = await set([one, sameA], { add: [d, a], replace: true, confirm: true });
    const cleared = await set([one, sameA], { replace: true, confirm: true });
    const undone = await set([one], { add: first(start[0]!)["after"], replace: true, confirm: true });
    const again = await set([one], { replace: true, confirm: true });
    const left = await call(c.tools, "lr_list_keywords", { query: `AVG${c.run}`, refresh: true });
    return {
      checks: {
        "refused without confirm": unconfirmed["code"] === "CONFIRM_REQUIRED", "both hold exactly the new two": same(after(swapped), [[a, d], [a, d]]),
        "both cleared": same(after(cleared), [[], []]), "put back from before": same(after(undone), [[a, b]]), "still in the Keyword List": left["count"] === 3,
      },
      detail: { start, unconfirmed, swapped, cleared, undone, again, left },
    };
  });
}

async function bokeh(c: FixCheck): Promise<void> {
  const { one } = c.photos;
  await step(c, "#334: the bokeh shape read back is the one asked for", async () => {
    const seen: Json = {};
    const checks: Record<string, boolean> = {};
    for (const bokeh of ["Ring", "SoapBubble", "Blade", "Anamorphic", "Circle"]) {
      const j = await call(c.tools, "lr_set_lens_blur", { uuids: [one], active: true, amount: 50, bokeh });
      const again = first(await call(c.tools, "lr_set_lens_blur", { uuids: [one], bokeh }));
      const read = obj(obj(first(j)["lens_blur"])["after"])["bokeh"];
      checks[bokeh] = read === bokeh && again["status"] === "unchanged";
      seen[bokeh] = { j, again };
    }
    const end = await call(c.tools, "lr_set_lens_blur", { uuids: [one], active: false });
    return { checks, detail: { seen, end } };
  });
}

async function sameCapture(c: FixCheck): Promise<void> {
  const { one } = c.photos;
  await step(c, "#335, #328: a darker virtual copy is the same capture, and the summary can leave it out", async () => {
    const copy = String(list((await call(c.tools, "lr_create_virtual_copies", { uuids: [one], copy_name: "AVG fixes check" }))["photos"])[0]?.["copy_uuid"] ?? "");
    const dark = await call(c.tools, "lr_set_develop_settings", { uuids: [copy], settings: { Exposure2012: -1 } });
    const distance = async (label: string, cached: boolean) => hashDistance(await dHash(await c.render(one, `one-${label}`, cached)), await dHash(await c.render(copy, `copy-${label}`, cached)));
    // The tool looks at Lightroom's cached previews, which lag after an edit: in run 1 the pair was not grouped [handle:
    // docs\reports\phase11\FIXES-2026-12.md "Run 1"]. So: how far apart they are now, and when they have caught up.
    const cached: Array<{ ms: number; distance: number }> = [];
    const began = performance.now();
    do {
      if (cached.length > 0) await new Promise((resolve) => setTimeout(resolve, 3000));
      cached.push({ ms: Math.round(performance.now() - began), distance: await distance(`cached-${cached.length}`, true) });
    } while (cached.at(-1)!.distance > 10 && performance.now() - began < (c.settleMs ?? 40_000));
    const exact = await distance("exact", false);
    const pair = await call(c.tools, "lr_find_duplicates", { uuids: [one, copy] });
    const g = list(pair["groups"])[0] ?? {};
    const gap = (key: string) => Math.abs(Math.log(Number(list(g["photos"])[0]?.[key]) / Number(list(g["photos"])[1]?.[key])));
    const both = await call(c.tools, "lr_summarize_develop_settings", { uuids: [one, copy] });
    const alone = await call(c.tools, "lr_summarize_develop_settings", { uuids: [one, copy], virtual_copies: false });
    return {
      checks: {
        "one group, no keeper": list(pair["groups"]).length === 1 && g["suggested_keeper"] === null && same(g["review_reasons"], ["same_capture"]),
        "the evened sharpness is closer than the raw one": gap("sharpness_evened") < gap("sharpness"),
        "both read, then the photo alone": both["read"] === 2 && alone["read"] === 1 && alone["virtual_copies_left_out"] === 1,
        "capture dates counted": obj(list(both["groups"])[0]?.["capture_dates"])["dates"] === 1,
      },
      detail: { dark, cached, exact, pair, both, alone },
    };
  });
}

/** `rest`: without the black and white and bokeh steps, which take most of the time. */
export async function runFixSteps(c: FixCheck, rest = false): Promise<void> {
  if (!rest) await blackAndWhite(c);
  await files(c);
  await keywords(c);
  if (!rest) await bokeh(c);
  await sameCapture(c);
}

/** Issue #325: the whole keyword tree read again five times running, counted and timed; no keyword is kept. For any catalog. */
export async function keywordReads(c: StepLog): Promise<void> {
  await step(c, "#325: five fresh keyword listings in a row", async () => {
    const reads: Json[] = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const j = await call(c.tools, "lr_list_keywords", { refresh: true, limit: 1 });
      reads.push({ count: j["count"], code: j["code"], message: j["message"], ms: Math.round(performance.now() - start) });
    }
    return { checks: { "every one answered": reads.every((r) => typeof r["count"] === "number"), "the same count each time": new Set(reads.map((r) => r["count"])).size === 1 }, detail: reads };
  });
}
