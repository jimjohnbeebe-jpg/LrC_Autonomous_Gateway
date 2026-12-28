// `npm run files:check`'s parts (engine\src\devtools\files-check.ts) against a made-up Lightroom, so the harness is known to
// run before it meets the real one.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { importRaws, runFiles, SOURCES } from "../src/devtools/files-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { openCatalog } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

afterEach(() => vi.restoreAllMocks());

let tools: Tools;
/** Whether Lightroom writes an .acr with a photo without masks. */
let acrAlways: boolean;
beforeEach(() => {
  acrAlways = false;
  openCatalog(client, "D:\\Checks.lrcat");
  const exportDir = path.join(tmp, "exports");
  let n = 0;
  plugin.handlers.set("export_photo", async (p) => {
    const file = [...lr.files.byPath].find(([, uuid]) => uuid === p["photo_uuid"])?.[0];
    if (file === undefined) return { ok: false, error: { code: "unknown_photo", message: "no photo has that uuid", recoverable: false } };
    const dir = path.join(exportDir, `req-${++n}`);
    mkdirSync(dir, { recursive: true });
    const base = path.join(dir, path.basename(file, ".NEF"));
    const files = p["format"] === "original" ? [`${base}.NEF`, `${base}.xmp`, ...(acrAlways || base.endsWith("-a") ? [`${base}.acr`] : [])] : [`${base}.jpg`];
    for (const f of files) writeFileSync(f, f.endsWith(".jpg") ? await sharp({ create: { width: 800, height: 533, channels: 3, background: "grey" } }).jpeg().toBuffer() : f.endsWith(".NEF") ? Buffer.alloc(1_000_001) : "x");
    return { ok: true, payload: { uuid: p["photo_uuid"], filename: path.basename(file), dir, files, ...(p["remove_location"] !== undefined ? { remove_location: p["remove_location"] } : {}), export_ms: 1 } };
  });
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, exportDir, exportRecordDir: path.join(tmp, "records"), engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

async function run(only?: string[], broken = false): Promise<Step[]> {
  const [fixtures, dir] = [path.join(tmp, "fixtures"), path.join(tmp, "work")];
  mkdirSync(fixtures, { recursive: true });
  for (const f of SOURCES) writeFileSync(path.join(fixtures, f), f);
  const raws = await importRaws(tools, fixtures, dir, "AVGFC-1");
  const steps: Step[] = [];
  await runFiles({ tools: broken ? ({} as Tools) : tools, client, say: () => undefined, steps, dir, run: "AVGFC-1", raws }, only);
  return steps;
}

it.each([false, true])("runs to its end; an .acr with every original: %s", async (always) => {
  acrAlways = always;
  const s = await run();
  expect(s.filter((x) => !x.ok)).toEqual([]);
  expect(s).toHaveLength(4);
});

it("runs only the parts asked for, and refuses one it does not have", async () => {
  expect((await run(["423"])).every((s) => s.step.startsWith("#423"))).toBe(true);
  await expect(runFiles({} as Parameters<typeof runFiles>[0], ["1"])).rejects.toThrow(/no part 1/);
});

it("passes nothing when every tool fails", async () => {
  const s = await run(undefined, true);
  expect(s.length).toBeGreaterThan(3);
  expect(s.filter((x) => x.ok)).toEqual([]);
});
