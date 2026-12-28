// `npm run files:check`'s parts (engine\src\devtools\files-check.ts) against a made-up Lightroom, so the harness is known to
// run before it meets the real one.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { importRaws, PARTS, putBack, runFiles, SOURCES } from "../src/devtools/files-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService, type RenderedPreview } from "../src/preview/index.js";
import { installCompare, openCatalog } from "./helpers/compare-sim.js";
import { nef, picture } from "./helpers/raw-files.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

afterEach(() => vi.restoreAllMocks());

let tools: Tools;
/** Whether Lightroom writes an .acr with a photo without masks. */
let acrAlways: boolean;
/** The photo each virtual copy is of. */
const masterOf = new Map<string, string>();
beforeEach(() => {
  const search = plugin.handlers.get("search_photos")!;
  installCompare(plugin, lr);
  plugin.handlers.set("search_photos", search); // the library's, not the copies'
  const master = plugin.handlers.get("copy_photo")!;
  plugin.handlers.set("copy_photo", async (p, id) => {
    const r = (await master(p, id)) as { payload: { copy: { uuid: string } } };
    masterOf.set(r.payload.copy.uuid, String(p["photo_uuid"]));
    return r as never;
  });
  acrAlways = false;
  openCatalog(client, "D:\\Checks.lrcat");
  const exportDir = path.join(tmp, "exports");
  let n = 0;
  plugin.handlers.set("export_photo", async (p) => {
    const copy = lr.copies.get(String(p["photo_uuid"]));
    const file = [...lr.files.byPath].find(([, uuid]) => uuid === (copy ? masterOf.get(copy.uuid) : p["photo_uuid"]))?.[0];
    if (file === undefined) return { ok: false, error: { code: "unknown_photo", message: "no photo has that uuid", recoverable: false } };
    const dir = path.join(exportDir, `req-${++n}`);
    mkdirSync(dir, { recursive: true });
    const base = path.join(dir, path.basename(file, ".NEF"));
    const format = String(p["format"]);
    if (format === "jxl" || format === "avif") {
      const file = `${base}.${format}`;
      // Larger with the quality; an AVIF sharp can read.
      const size = 1000 * (p["lossless"] === true ? 200 : Number(p["quality"])) + Number(p["bit_depth"] ?? 16);
      const head = format === "jxl" ? Buffer.from([0xff, 0x0a]) : await sharp({ create: { width: 1600, height: 1067, channels: 3, background: "grey" } }).avif({ effort: 0 }).toBuffer();
      writeFileSync(file, Buffer.concat([head, Buffer.alloc(size)]));
      return { ok: true, payload: { uuid: p["photo_uuid"], filename: path.basename(file), dir, files: [file], export_ms: 1 } };
    }
    const files = p["format"] === "original" ? [`${base}.NEF`, `${base}.xmp`, ...(acrAlways || base.endsWith("-a") ? [`${base}.acr`] : [])] : [`${base}.jpg`];
    for (const f of files) writeFileSync(f, f.endsWith(".xmp") ? `<x crs:LocalExposure2012="9" crs:Exposure2012="${String(copy?.settings["Exposure2012"] ?? "+0.10")}"/>` : f.endsWith(".jpg") ? await sharp({ create: { width: 800, height: 533, channels: 3, background: "grey" } }).jpeg().toBuffer() : f.endsWith(".NEF") ? Buffer.alloc(1_000_001) : "x");
    return { ok: true, payload: { uuid: p["photo_uuid"], filename: path.basename(file), ...(copy ? { copy_name: copy.copy_name } : {}), dir, files, ...(p["remove_location"] !== undefined ? { remove_location: p["remove_location"] } : {}), export_ms: 1 } };
  });
  plugin.handlers.set("delete_collection", (p) => {
    const at = lr.library.collections.findIndex((c) => c.local_id === p["collection_id"]);
    const [gone] = lr.library.collections.splice(at, 1);
    return { ok: true, payload: { deleted: true, before: { local_id: p["collection_id"], name: gone?.name, smart: false, photo_count: gone?.photos.length } } };
  });
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, exportDir, exportRecordDir: path.join(tmp, "records"), engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

async function run(only?: string[], broken = false, readable = true): Promise<Step[]> {
  const [fixtures, dir] = [path.join(tmp, "fixtures"), path.join(tmp, "work")];
  mkdirSync(fixtures, { recursive: true });
  const shot = await picture(1800, 1200);
  const raw = nef([shot], { orientation: 1, date: "2026:09:06 11:12:07" });
  for (const f of SOURCES) writeFileSync(path.join(fixtures, f), readable && f.endsWith(".NEF") ? raw : f);
  vi.spyOn(PreviewService.prototype, "render").mockResolvedValue({ jpeg: shot } as RenderedPreview); // Lightroom's render of it
  const raws = await importRaws(tools, fixtures, dir, "AVGFC-1");
  const steps: Step[] = [];
  await runFiles({ tools: broken ? ({} as Tools) : tools, client, say: () => undefined, steps, dir, run: "AVGFC-1", raws, many: 12 }, only);
  return steps;
}

it.each([false, true])("runs to its end; an .acr with every original: %s", async (always) => {
  acrAlways = always;
  const s = await run();
  expect(s.filter((x) => !x.ok)).toEqual([]);
  expect(s).toHaveLength(13);
});

it("takes its photos out again and deletes its folder, or keeps it while they may be in the catalog", async () => {
  await run(["423"]);
  const dir = path.join(tmp, "work");
  const remove = (removed: boolean) => plugin.handlers.set("remove_photos", (p) => {
    const uuids = p["photo_uuids"] as string[];
    if (removed) lr.library.photos.splice(0, lr.library.photos.length, ...lr.library.photos.filter((x) => !uuids.includes(x.uuid)));
    return { ok: true, payload: { status: removed ? "removed" : "failed", removed: removed ? uuids : [], not_removed: removed ? [] : uuids, missing: [] } };
  });
  remove(false);
  expect([(await putBack(tools, dir, "AVGFC-1")).ok, existsSync(dir)]).toEqual([false, true]);
  remove(true);
  expect(await putBack(tools, dir, "AVGFC-1")).toMatchObject({ ok: true });
  expect(existsSync(dir)).toBe(false);
  expect(lr.library.photos.some((p) => p.filename.startsWith("AVGFC-1"))).toBe(false);
});

it("runs only the parts asked for, and refuses one it does not have", async () => {
  expect((await run(["423"])).every((s) => s.step.startsWith("#423"))).toBe(true);
  await expect(runFiles({} as Parameters<typeof runFiles>[0], ["1"])).rejects.toThrow(/no part 1/);
});

it("passes nothing when every tool fails", async () => {
  // 405 has tools of its own, for a closed Lightroom: the next test.
  const s = await run(Object.keys(PARTS).filter((k) => k !== "405"), true);
  expect(s.length).toBeGreaterThan(3);
  expect(s.filter((x) => x.ok)).toEqual([]);
});

it("#405 passes no picture of a raw it cannot read", async () => {
  const s = await run(["405"], false, false);
  expect(s.filter((x) => x.ok).map((x) => x.step)).toEqual(["#405: only the chosen photo is imported"]);
});
