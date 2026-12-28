// GitHub issue #353: lr_import_photos' metadata_preset and develop_preset (mcp\import-presets.ts) against the simulated
// Lightroom, whose presets are helpers\presets-sim.ts's. What Lightroom does with them is not shown here
// (docs\reports\phase11\IMPORT-FILES-411-353.md).

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { FILE_DEFS } from "../src/mcp/defs-files.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { tiff } from "./helpers/exif.js";
import { installPresets } from "./helpers/presets-sim.js";
import { client, fails, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let tools: Tools;
let source: string;
let copyTo: string;
beforeEach(() => {
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  installPresets();
  const metadata = [{ name: "Rights", id: "M-1" }, { name: "Old", id: "C:\\Presets\\Old.lrtemplate" }, { name: "twice", id: "M-2" }, { name: "TWICE", id: "M-3" }];
  plugin.handlers.set("list_metadata_presets", () => ({ ok: true, payload: { presets: metadata } }));
  source = path.join(tmp, "card");
  copyTo = path.join(tmp, "Photos");
  mkdirSync(source, { recursive: true });
  for (const [i, second] of ["07", "08"].entries()) writeFileSync(path.join(source, `_OZ8000${i + 1}.NEF`), tiff(true, `2026:09:06 11:12:${second}`));
});
const imports = () => plugin.received.filter((r) => r.name === "import_photo").map((r) => r.payload);
/** import_photo as sent for the photos, without the question whether the plugin knows presets. */
const photos = () => imports().filter((p) => p["path"] !== "");
const all = { now: () => 0, ms: 1e9 };
const SKY = { name: "Adaptive: Sky", folder: "Adaptive: Sky", scope: "lightroom", uuid: "U-SKY" };

describe("lr_import_photos presets (issue #353)", () => {
  it("sends both with every photo, by name or id, and names them in the answer", async () => {
    const out = await tools.importPhotos({ source, metadata_preset: "rights", develop_preset: "U-SKY" }, all);
    expect(photos()).toEqual([1, 2].map((n) => ({ path: path.join(source, `_OZ8000${n}.NEF`), metadata_preset: "M-1", develop_preset: "U-SKY" })));
    expect(out.json).toMatchObject({ metadata_preset: { name: "Rights", id: "M-1" }, develop_preset: SKY, failed: [] });
    expect(out.json["imported"]).toHaveLength(2);
  });

  it("sends neither, and asks nothing about presets, without the arguments", async () => {
    const out = await tools.importPhotos({ source }, all);
    expect(imports()).toEqual([1, 2].map((n) => ({ path: path.join(source, `_OZ8000${n}.NEF`) })));
    expect(plugin.received.some((r) => /presets/.test(r.name))).toBe(false);
    expect(out.json).not.toHaveProperty("develop_preset");
  });

  it.each([
    ["an unknown metadata preset", { metadata_preset: "Nobody's" }, "PRESET_NOT_FOUND"],
    ["an unknown Develop preset", { develop_preset: "Nobody's" }, "PRESET_NOT_FOUND"],
    ["one of LrC-AVG's checkpoints", { develop_preset: "Warm v1" }, "PRESET_NOT_FOUND"],
    ["a Develop preset name in two folders", { develop_preset: "Warm" }, "PRESET_AMBIGUOUS"],
    ["a metadata preset name in two cases", { metadata_preset: "Twice" }, "PRESET_AMBIGUOUS"],
    ["a metadata preset listed by its file", { metadata_preset: "Old" }, "PRESET_NOT_USABLE"],
  ])("refuses %s before anything is copied or imported", async (_name, args, code) => {
    for (const dry_run of [false, true]) {
      const err = await fails(tools.importPhotos({ source, copy_to: copyTo, ...args, dry_run }, all));
      expect(err.code).toBe(code);
      expect(err.message).toContain("Nothing was copied or imported.");
    }
    expect(photos()).toEqual([]);
    expect(existsSync(copyTo)).toBe(false);
  });

  it("takes the exact name of two that differ in case, and one preset listed twice as one", async () => {
    const out = await tools.importPhotos({ source, dry_run: true, metadata_preset: "TWICE", develop_preset: "u-warm" }, all);
    expect(out.json).toMatchObject({ metadata_preset: { id: "M-3" }, develop_preset: { uuid: "U-WARM" } });
  });

  it("refuses a plugin that would drop them, copying nothing", async () => {
    lr.files.oldPlugin = true;
    expect((await fails(tools.importPhotos({ source, copy_to: copyTo, develop_preset: "U-SKY" }, all))).code).toBe("PLUGIN_TOO_OLD");
    expect(photos()).toEqual([]);
    expect(existsSync(copyTo)).toBe(false);
    expect((await tools.importPhotos({ source }, all)).json["imported"]).toHaveLength(2);
  });

  it("dry_run names them and changes nothing", async () => {
    const out = await tools.importPhotos({ source, copy_to: copyTo, metadata_preset: "M-1", develop_preset: "Adaptive: Sky", dry_run: true }, all);
    expect(out.json).toMatchObject({ dry_run: true, metadata_preset: { name: "Rights" }, develop_preset: SKY });
    expect(out.json["planned"]).toHaveLength(2);
    expect(photos()).toEqual([]);
    expect(existsSync(copyTo)).toBe(false);
  });

  it("goes with copy_to, stack_gap_seconds and resume_after", async () => {
    const args = { source, copy_to: copyTo, metadata_preset: "M-1", develop_preset: "U-SKY" };
    let t = 0;
    const first = await tools.importPhotos(args, { now: () => (t += 10), ms: 5 });
    expect(first.json).toMatchObject({ not_yet: 1, resume_after: path.join(source, "_OZ80001.NEF") });
    await tools.importPhotos({ ...args, resume_after: String(first.json["resume_after"]) }, all);
    const sent = { metadata_preset: "M-1", develop_preset: "U-SKY" };
    expect(photos()).toEqual([1, 2].map((n) => ({ path: path.join(copyTo, `_OZ8000${n}.NEF`), ...sent })));
    await tools.importPhotos({ ...args, copy_to: path.join(tmp, "Stacked"), stack_gap_seconds: 1 }, all);
    expect(photos().slice(2)).toEqual([expect.objectContaining(sent), expect.objectContaining({ ...sent, stack_with: "SIM-IMP-3" })]);
  });

  it("refuses an empty name in the arguments", () => {
    const s = FILE_DEFS.find((d) => d.name === "lr_import_photos")?.schema as (typeof FILE_DEFS)[number]["schema"];
    expect(s.safeParse({ source: "C:\\Card", metadata_preset: "Rights", develop_preset: "Warm" }).success).toBe(true);
    expect(s.safeParse({ source: "C:\\Card", develop_preset: " " }).success).toBe(false);
  });
});
