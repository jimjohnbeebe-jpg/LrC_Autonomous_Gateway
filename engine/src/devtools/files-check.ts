// `npm run files:check`: the file features of the parity run (lane "Files") in Lightroom, one part for each issue; the
// command line is files-check-cli.ts. Nothing is asked. Parts so far: #346 (export record), #423 (an older .acr),
// #367 (client favorites), #282 (JPEG XL and AVIF), #399 (virtual copies as originals).
// Report: docs\reports\phase11\FILES.md.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BridgeClient } from "../bridge/index.js";
import { exportRecordSchema, writtenFormat, type ExportRecord } from "../library/index.js";
import type { Tools } from "../mcp/index.js";
import { browse } from "./files-check-browse.js";
import { call, step, type Json, type StepLog } from "./library-check.js";

/** One raw with its .xmp (AI masks in it) and .acr, and one as it left the camera (fixtures of import-files-check.ts). */
export const MASKS = "20260906-_OZ80005";
export const PLAIN = "20260907-_OZ80093";
export const SOURCES = [`${MASKS}.NEF`, `${MASKS}.xmp`, `${MASKS}.acr`, `${PLAIN}.NEF`];

/** `dir`: an empty folder of this run's; `run`: how the names of its photos start; `raws`: [with masks, plain], imported; `many`: how many files #405 times. */
export type Deps = StepLog & { client: BridgeClient; dir: string; run: string; raws: [string, string]; many?: number };

const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const names = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);
const load = (file: unknown): ExportRecord => exportRecordSchema.parse(JSON.parse(readFileSync(String(file), "utf8")));

/** Copies the fixtures under this run's names and imports them: [with masks, plain]. */
export async function importRaws(tools: Tools, fixtures: string, dir: string, run: string): Promise<[string, string]> {
  const source = path.join(dir, "photos");
  mkdirSync(source, { recursive: true });
  for (const f of SOURCES) copyFileSync(path.join(fixtures, f), path.join(source, `${run}-${f.startsWith(MASKS) ? "a" : "b"}${path.extname(f)}`));
  const j = await call(tools, "lr_import_photos", { source });
  const [a, b] = ["-a.NEF", "-b.NEF"].map((end) => rows(j["imported"]).find((p) => String(p["path"]).endsWith(end))?.["uuid"]);
  if (typeof a !== "string" || typeof b !== "string") throw new Error(`the import did not bring both copies in: ${JSON.stringify(j).slice(0, 500)}`);
  return [a, b];
}

/** Takes this run's photos out of the catalog, then deletes its folder; the folder stays while a photo may be in the catalog. */
export async function putBack(tools: Tools, dir: string, run: string): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: run, limit: 100 });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const uuids = rows(found["photos"]).map((p) => p["uuid"]);
  const answer = uuids.length > 0 ? await call(tools, "lr_remove_photos", { uuids, confirm: true }) : null;
  if (answer && answer["status"] !== "removed") return { ok: false, answer };
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(dir), answer };
}

/** Every file of the record is there with the bytes it names. */
const bytesAreRight = (r: ExportRecord): boolean => r.photos.every((p) => p.files.every((f) => f.status === "skipped" || (existsSync(f.path) && statSync(f.path).size === f.bytes)));

async function exportRecord(d: Deps): Promise<void> {
  const NONE = "00000000-0000-0000-0000-000000000000";
  await step(d, "#346: a record names the photo of every file, a failed one too", async () => {
    const folder = path.join(d.dir, "record");
    const args = { uuids: [d.raws[0], NONE, d.raws[1]], folder, format: "jpeg", long_edge: 800, record: true };
    const one = await call(d.tools, "lr_export_photos", args);
    const r = load(one["record"]);
    const before = readFileSync(String(one["record"]), "utf8");
    const two = await call(d.tools, "lr_export_photos", { ...args, on_existing: "skip" });
    const good = r.photos.filter((p) => p.status === "exported");
    return {
      checks: {
        "a row for each photo, in order": JSON.stringify(r.photos.map((p) => p.uuid)) === JSON.stringify(args.uuids),
        "two exported, the made-up one failed": good.length === 2 && r.photos[1]?.status === "failed",
        "the photos' own names": r.photos[0]?.filename === `${d.run}-a.NEF` && r.photos[2]?.filename === `${d.run}-b.NEF`,
        "the long edge is 800": good.every((p) => p.files.length === 1 && Math.max(p.files[0]?.width ?? 0, p.files[0]?.height ?? 0) === 800),
        "the bytes are the files'": bytesAreRight(r),
        "the open catalog is named": r.catalog !== null && r.catalog === d.client.hello()?.catalog_path,
        "nothing but pictures beside the export": names(folder).length === 2 && names(folder).every((n) => n.endsWith(".jpg")),
        "a second export has a record of its own and leaves the first": two["record"] !== one["record"] && readFileSync(String(one["record"]), "utf8") === before,
        "skipped photos are said to be skipped": load(two["record"]).photos.filter((p) => p.status === "skipped").length === 2,
      },
      detail: { one, two, record: r },
    };
  });
  await step(d, "#346: an export continued in a second call is one run", async () => {
    let ticks = 0;
    const args = { uuids: [...d.raws], folder: path.join(d.dir, "record-parts"), format: "original" as const, record: true };
    const one = (await d.tools.exportPhotos(args, { now: () => (ticks += 10), ms: 5 })).json; // its time is over after the first photo
    const two = await call(d.tools, "lr_export_photos", { ...args, uuids: one["not_yet"], done_before: 1 });
    const [a, b] = [load(one["record"]), load(two["record"])];
    return {
      checks: {
        "one run, parts 1 and 2": a.run_id === b.run_id && a.part === 1 && b.part === 2,
        "the first part says the second photo waits": a.photos.map((p) => p.status).join() === "exported,not_started",
        "the second part has it": b.photos.length === 1 && b.photos[0]?.status === "exported",
        "an original's sidecars are rows too": (a.photos[0]?.files.length ?? 0) > 1 && bytesAreRight(a) && bytesAreRight(b),
      },
      detail: { a, b },
    };
  });
}

const STALE = "AVG check: an older .acr";
async function oldAcr(d: Deps): Promise<void> {
  const seen: Json = {};
  for (const [which, uuid] of [["with masks", d.raws[0]], ["without masks", d.raws[1]]] as const) {
    await step(d, `#423: an original ${which} over an older raw, .xmp and .acr`, async () => {
      const probe = path.join(d.dir, `acr-names-${which}`);
      await call(d.tools, "lr_export_photos", { uuids: [uuid], folder: probe, format: "original" });
      const wrote = names(probe);
      const raw = wrote.find((n) => /\.nef$/i.test(n)) ?? "none.NEF";
      const base = raw.slice(0, -4);
      const folder = path.join(d.dir, `acr-${which}`);
      mkdirSync(folder);
      for (const end of [".NEF", ".xmp", ".acr"]) writeFileSync(path.join(folder, base + end), STALE);
      const j = await call(d.tools, "lr_export_photos", { uuids: [uuid], folder, format: "original", on_existing: "overwrite" });
      const own = wrote.some((n) => /\.acr$/i.test(n));
      seen[which] = own;
      d.say(`  Lightroom writes an .acr with it: ${own ? "YES" : "NO"}`);
      const holding = names(folder).filter((n) => readFileSync(path.join(folder, n)).equals(Buffer.from(STALE)));
      const old = rows(rows(j["exported"])[0]?.["old_sidecars"]);
      return {
        checks: {
          "the raw is the new one": statSync(path.join(folder, raw)).size > 1_000_000,
          "no older .acr can attach to it": !holding.some((n) => /\.acr$/i.test(n)),
          [own ? "nothing was set aside" : "the older .acr is kept as .acr.old"]: own ? old.length === 0 : holding.includes(`${base}.acr.old`),
          [own ? "every older file was replaced" : "the answer names it"]: own ? holding.length === 0 : old.some((o) => String(o["renamed_to"]).endsWith(".acr.old")),
        },
        detail: { wrote, after: names(folder), still_old: holding, answer: j },
      };
    });
  }
}

async function favorites(d: Deps): Promise<void> {
  await step(d, "#367: a client's list finds a renamed export and makes the collection", async () => {
    const folder = path.join(d.dir, "favorites");
    const args = { uuids: [...d.raws], folder, format: "jpeg", long_edge: 400, record: true };
    await call(d.tools, "lr_export_photos", args);
    await call(d.tools, "lr_export_photos", args); // "-a-2.jpg": a name no photo of the catalog has
    const collection = `${d.run} favorites`;
    const listed = async () => rows((await call(d.tools, "lr_list_collections", { limit: 500 }))["collections"]).filter((c) => c["name"] === collection);
    const list = `Hi, we love these:\n${d.run}-a-2.jpg, ${d.run}-b.jpg\nand ${d.run}-none.jpg!`;
    const shown = await call(d.tools, "lr_client_favorites", { list, collection });
    const before = await listed();
    const made = await call(d.tools, "lr_client_favorites", { proposal_id: shown["proposal_id"], confirm: true });
    const again = await call(d.tools, "lr_client_favorites", { proposal_id: shown["proposal_id"], confirm: true });
    const id = (made["collection"] as Json | undefined)?.["id"];
    const inside = rows((await call(d.tools, "lr_search_photos", { collection_id: id }))["photos"]).map((p) => p["uuid"]);
    const full = await call(d.tools, "lr_client_favorites", { list, collection });
    const deleted = await call(d.tools, "lr_delete_collection", { collection_id: id, confirm: true });
    const by = Object.fromEntries(rows(shown["matched"]).map((m) => [m["name"], [m["uuid"], m["by"]]]));
    return {
      checks: {
        "both names are matched through the record": JSON.stringify(by) === JSON.stringify({ [`${d.run}-a-2.jpg`]: [d.raws[0], "record"], [`${d.run}-b.jpg`]: [d.raws[1], "record"] }),
        "the third is missing": JSON.stringify(shown["missing"])?.includes(`${d.run}-none.jpg`) === true,
        "nothing was made before the yes": before.length === 0,
        "the collection holds exactly the two": made["created"] === true && JSON.stringify([...inside].sort()) === JSON.stringify([...d.raws].sort()),
        "a proposal works once": again["code"] === "PROPOSAL_UNKNOWN",
        "a collection with photos in it is refused": full["code"] === "COLLECTION_EXISTS",
        "the collection was taken out again": deleted["deleted"] === true && (await listed()).length === 0,
      },
      detail: { shown, made, again, inside, full, deleted },
    };
  });
}

async function newFormats(d: Deps): Promise<void> {
  /** One export of the plain raw: its only file, or none. */
  const one = async (what: string, args: Json) => {
    const folder = path.join(d.dir, `282-${what}`);
    const answer = await call(d.tools, "lr_export_photos", { uuids: [d.raws[1]], folder, long_edge: 1600, record: true, ...args });
    const [file, ...more] = names(folder).map((n) => path.join(folder, n));
    const only = file !== undefined && more.length === 0;
    return { answer, bytes: only ? statSync(file).size : 0, type: only ? await writtenFormat(file) : null, name: file ?? null };
  };
  await step(d, "#282: JPEG XL at two qualities, without loss and with 8 bits", async () => {
    const jxl = { format: "jxl" };
    const [low, high] = [await one("jxl-30", { ...jxl, quality: 30 }), await one("jxl-95", { ...jxl, quality: 95 })];
    const [lossless, bits8] = [await one("jxl-lossless", { ...jxl, lossless: true }), await one("jxl-95-8", { ...jxl, quality: 95, bit_depth: 8 })];
    const all = [low, high, lossless, bits8];
    return {
      checks: {
        "each is a JPEG XL by its first bytes, named .jxl": all.every((x) => x.type === "jxl" && /\.jxl$/i.test(String(x.name))),
        "quality 95 is larger than 30": high.bytes > low.bytes,
        "without loss is larger still": lossless.bytes > high.bytes,
        "8 bits make another file than 16": bits8.bytes !== high.bytes,
      },
      detail: { low, high, lossless, bits8 },
    };
  });
  await step(d, "#282: AVIF at two qualities, its size in the record", async () => {
    const [low, high] = [await one("avif-30", { format: "avif", quality: 30 }), await one("avif-95", { format: "avif", quality: 95 })];
    const file = load(high.answer["record"]).photos[0]?.files[0];
    return {
      checks: {
        "each is an AVIF by its first bytes, named .avif": [low, high].every((x) => x.type === "avif" && /\.avif$/i.test(String(x.name))),
        "quality 95 is larger than 30": high.bytes > low.bytes,
        "the long edge is 1600": Math.max(file?.width ?? 0, file?.height ?? 0) === 1600,
      },
      detail: { low, high, file },
    };
  });
}

/** Every file of the folder with its hash. */
const hashes = (dir: string): Record<string, string> => Object.fromEntries(names(dir).map((n) => [n, createHash("sha256").update(readFileSync(path.join(dir, n))).digest("hex")]));
/** The photo's own exposure in an XMP: an attribute or an element. */
const exposureIn = (file: string): number => Number(/crs:Exposure2012(?:="|>)([-+]?[\d.]+)/.exec(readFileSync(file, "utf8"))?.[1] ?? Number.NaN);

async function copyOriginals(d: Deps): Promise<void> {
  const master = d.raws[0]; // it has masks, and an .xmp and .acr of its own beside it
  await step(d, "#399: a raw and two virtual copies as originals, each with its own settings", async () => {
    const look: Array<[uuid: string, ev: number]> = [];
    for (const [name, ev] of [["AVG one", 1], ["AVG two", -1.5]] as const) {
      const made = rows((await call(d.tools, "lr_create_virtual_copies", { uuids: [master], copy_name: name }))["photos"])[0];
      const uuid = String(made?.["copy_uuid"]);
      await call(d.tools, "lr_set_develop_settings", { uuids: [uuid], settings: { Exposure2012: ev } });
      look.push([uuid, ev]);
    }
    const photos = path.join(d.dir, "photos");
    const before = hashes(photos);
    const folder = path.join(d.dir, "399-originals");
    const args = { uuids: [master, ...look.map(([uuid]) => uuid)], folder, format: "original" };
    const one = await call(d.tools, "lr_export_photos", args);
    const wrote = hashes(folder);
    const seen = rows(one["exported"]).map((e) => {
      const files = rows(e["files"]).map((f) => String(f["file"]));
      const xmp = files.find((f) => /\.xmp$/i.test(f));
      return { uuid: e["uuid"], copy_name: e["copy_name"] ?? null, stems: new Set(files.map((f) => path.parse(f).name)).size, kinds: files.map((f) => path.extname(f).toLowerCase()).sort(), ev: xmp ? exposureIn(xmp) : null };
    });
    const again = await call(d.tools, "lr_export_photos", { ...args, on_existing: "skip" });
    const afterSkip = hashes(folder);
    const over = await call(d.tools, "lr_export_photos", { ...args, uuids: [look[1]?.[0]], on_existing: "overwrite" });
    const first = names(folder).find((n) => /-a\.xmp$/i.test(n)); // the master's name: the copy's group now has it
    return {
      checks: {
        "three raws, each with an .xmp and an .acr of its name": seen.length === 3 && seen.every((s) => s.stems === 1 && s.kinds.join() === ".acr,.nef,.xmp"),
        "each copy's .xmp has its own exposure": look.every(([uuid, ev]) => seen.find((s) => s.uuid === uuid)?.ev === ev),
        "the master's has neither": !look.some(([, ev]) => seen[0]?.ev === ev),
        "the answer names the copies": JSON.stringify(seen.map((s) => s.copy_name)) === JSON.stringify([null, "AVG one", "AVG two"]),
        "a second export with skip keeps every file as it was, and overwrites none": Object.entries(wrote).every(([n, h]) => afterSkip[n] === h),
        "overwriting with the second copy replaces the raw's .xmp too": first !== undefined && exposureIn(path.join(folder, first)) === look[1]?.[1],
        "the raw, .xmp and .acr in the catalog's folder did not change": JSON.stringify(hashes(photos)) === JSON.stringify(before),
      },
      detail: { seen, one, again, over, files: names(folder) },
    };
  });
}

export const PARTS: Record<string, (d: Deps) => Promise<void>> = { "346": exportRecord, "423": oldAcr, "367": favorites, "282": newFormats, "399": copyOriginals, "405": browse };

/** The parts asked for (all without `only`); each runs whether the one before worked or not. */
export async function runFiles(d: Deps, only: readonly string[] = Object.keys(PARTS)): Promise<void> {
  for (const key of only) {
    const part = PARTS[key];
    if (part === undefined) throw new Error(`no part ${key}: there are ${Object.keys(PARTS).join(", ")}`);
    await part(d).catch((err: unknown) => d.steps.push({ step: `#${key} stopped`, ok: false, ms: 0, detail: String(err) }));
  }
}
