// lr_export_photos' `preset` (GitHub issue #351): which preset is found, what the arguments beat, what reaches the plugin
// as `settings`, and that numbered names count on across photos. Every preset here is made up.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { exportPresetArgs } from "../src/library/export-preset-args.js";
import { findExportPreset, MAX_TEMPLATES } from "../src/library/export-presets.js";
import { applyPreset, type GivenArgs } from "../src/library/export-preset-apply.js";
import { SETTING_KEYS } from "../src/library/export-preset-settings.js";
import { parseTemplate, type LuaTable } from "../src/library/lrtemplate.js";
import { FILE_DEFS } from "../src/mcp/defs-files.js";
import type { ToolContext } from "../src/mcp/tools-shared.js";
import { exportPhotos } from "../src/mcp/tools-export.js";
import { toToolError } from "../src/mcp/errors.js";
import { lr, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const text = (value: string, title = "P"): string => `s = { title = "${title}", type = "Export", value = { ${value} } }`;
const apply = (value: string, given: GivenArgs = { folder: "C:\\out" }) => {
  const t = parseTemplate(Buffer.from(text(value)));
  const v = exportPresetArgs(t);
  if (!v.usable) throw new Error(v.reason);
  return applyPreset(t.get("value") as LuaTable, v, given);
};

const FULL = `format = "JPEG", jpeg_quality = 0.8, size_doConstrain = true, size_resizeType = "megapixels", size_megapixels = 2, size_doNotEnlarge = true,
  size_resolution = 240, size_resolutionUnits = "inch", export_colorSpace = "ProPhotoRGB", outputSharpeningOn = true, outputSharpeningMedia = "glossy", outputSharpeningLevel = 3,
  embeddedMetadataOption = "copyrightOnly", removeFaceMetadata = true, removeLocationMetadata = false, collisionHandling = "overwrite", jpeg_useLimitSize = true, jpeg_limitSize = 500,
  useWatermark = true, watermarking_id = "<simpleCopyrightWatermark>", export_postProcessing = "revealInFinder"`;

describe("a preset under lr_export_photos' arguments", () => {
  it("passes on the settings, and names what it does not", () => {
    const a = apply(FULL);
    expect(a.args).toEqual({ format: "jpeg", folder: "C:\\out", quality: 80 });
    expect(a.settingsFor(0, 1)).toEqual({
      LR_size_doConstrain: true, LR_size_resizeType: "megapixels", LR_size_megapixels: 2, LR_size_doNotEnlarge: true, LR_size_resolution: 240, LR_size_resolutionUnits: "inch",
      LR_export_colorSpace: "ProPhotoRGB", LR_outputSharpeningOn: true, LR_outputSharpeningMedia: "glossy", LR_outputSharpeningLevel: 3, LR_jpeg_useLimitSize: true, LR_jpeg_limitSize: 500,
      LR_useWatermark: true, LR_watermarking_id: "<simpleCopyrightWatermark>", LR_embeddedMetadataOption: "copyrightOnly",
    });
    const not = a.not_applied.join("; ");
    for (const words of ["remove person info", "after the export: revealInFinder", "remove_location: false", "files already there: overwrite"]) expect(not).toContain(words);
    expect(a.applied.join("; ")).toContain("not yet confirmed");
    expect(a.overridden).toEqual([]);
  });

  it("lets the arguments win, and lists those that did", () => {
    const a = apply(FULL, { folder: "C:\\out", quality: 60, long_edge: 900, remove_location: false, on_existing: "skip" });
    expect(a.args).toMatchObject({ quality: 60, long_edge: 900, remove_location: false, on_existing: "skip" });
    const sent = a.settingsFor(0, 1) ?? {};
    for (const key of ["LR_size_resizeType", "LR_size_megapixels", "LR_jpeg_useLimitSize"] as const) expect(sent[key]).toBeUndefined();
    expect(sent.LR_size_doNotEnlarge).toBe(true);
    expect(a.overridden).toEqual(["quality", "long_edge", "on_existing"]);
    expect(apply('format = "JPEG", removeLocationMetadata = true', { folder: "C:\\out", remove_location: false }).overridden).toEqual(["remove_location"]);
  });

  it("removes the location a preset removes, and takes another format with its own settings only", () => {
    expect(apply('format = "JPEG", removeLocationMetadata = true').args.remove_location).toBe(true);
    const a = apply('format = "TIFF", export_bitDepth = 16, tiff_compressionMethod = "compressionMethod_none"');
    expect(a.args.bit_depth).toBe(16);
    expect(a.settingsFor(0, 1)).toEqual({ LR_tiff_compressionMethod: "compressionMethod_None" });
    const original = apply('format = "JPEG", export_colorSpace = "AdobeRGB", outputSharpeningOn = true', { folder: "C:\\out", format: "original" });
    expect(original.settingsFor(0, 1)).toBeUndefined();
    expect(original.overridden).toEqual(["format"]);
  });

  it("needs a folder when the preset has none, and takes the short edge and a size Lightroom alone can say", () => {
    expect(() => apply('format = "JPEG", export_destinationType = "chooseLater"', {})).toThrow("names no folder");
    const a = apply('format = "JPEG", size_doConstrain = true, size_resizeType = "shortEdge", size_maxWidth = 9, size_maxHeight = 700');
    expect(a.settingsFor(0, 1)).toMatchObject({ LR_size_resizeType: "shortEdge", LR_size_maxHeight: 700 });
    expect(apply('format = "JPEG", size_doConstrain = true, size_resizeType = "percentage", size_percentage = 50').not_applied.join()).toContain("50 %");
    expect(apply('format = "JPEG", export_colorSpace = "DisplayP3"').settingsFor(0, 1)).toMatchObject({ LR_export_colorSpace: "DisplayP3" });
    expect(apply('format = "JPEG", export_colorSpace = "Rec2020"').not_applied.join()).toContain("Rec2020");
  });

  it("counts on across the photos, each of which Lightroom exports alone", () => {
    const value = 'format = "JPEG", renamingTokensOn = true, initialSequenceNumber = 7, tokenCustomString = "Trip", tokens = "{{custom_token}}-{{naming_sequenceNumber_3Digits}}-{{naming_operationSequence_2Digits}}of{{naming_sequenceTotal_1Digit}}"';
    const a = apply(value);
    expect([0, 1, 2].map((i) => a.settingsFor(i, 3)?.LR_initialSequenceNumber)).toEqual([7, 8, 9]);
    expect(a.settingsFor(1, 3)?.LR_tokens).toBe("{{custom_token}}-{{naming_sequenceNumber_3Digits}}-02of3");
    const later = apply(value, { folder: "C:\\out", done_before: 2 }).settingsFor(0, 2);
    expect(later).toMatchObject({ LR_initialSequenceNumber: 9, LR_tokens: "{{custom_token}}-{{naming_sequenceNumber_3Digits}}-03of4" });
    expect(apply(value, { folder: "C:\\out", start_number: 20 }).settingsFor(1, 2)?.LR_initialSequenceNumber).toBe(21);
  });

  it("reads quality, bit depth and size for the format that is written, not the preset's own", () => {
    const size = 'size_doConstrain = true, size_resizeType = "longEdge", size_maxWidth = 1600, size_maxHeight = 1600, jpeg_quality = 0.6';
    expect(apply(`format = "ORIGINAL", ${size}`, { folder: "C:\\out", format: "jpeg" }).args).toMatchObject({ quality: 60, long_edge: 1600 });
    expect(apply('format = "JPEG", export_bitDepth = 16', { folder: "C:\\out", format: "tiff" }).args.bit_depth).toBe(16);
    expect(apply('format = "TIFF", jpeg_quality = 0.6', { folder: "C:\\out", format: "jpeg" }).args.quality).toBe(60);
    expect(apply('format = "TIFF", jpeg_quality = 0.6', { folder: "C:\\out", format: "jpeg", quality: 80 }).overridden).toEqual(["format", "quality"]);
  });

  it("lets color_space win over the preset's, and says so (issue #398)", () => {
    const value = 'format = "TIFF", export_colorSpace = "AdobeRGB"';
    const own = apply(value, { folder: "C:\\out" });
    expect(own.settingsFor(0, 1)?.LR_export_colorSpace).toBe("AdobeRGB");
    const a = apply(value, { folder: "C:\\out", color_space: "sRGB" });
    expect(a.settingsFor(0, 1)?.LR_export_colorSpace).toBe("sRGB");
    expect(a.overridden).toContain("color_space");
    expect(a.applied.join()).not.toContain("AdobeRGB");
    expect(apply(value, { folder: "C:\\out", color_space: "AdobeRGB" }).overridden).not.toContain("color_space");
    // sRGB in the preset is one too, though it is never carried (Greptile, PR #475).
    expect(apply('format = "TIFF", export_colorSpace = "sRGB"', { folder: "C:\\out", color_space: "AdobeRGB" }).overridden).toContain("color_space");
    expect(apply(value, { folder: "C:\\out", format: "original", color_space: "sRGB" }).overridden).toEqual(["format"]);
  });

  it("does not put the GPS position into the names unless remove_location is false", () => {
    const value = 'format = "JPEG", renamingTokensOn = true, tokens = "{{com.adobe.GPS}}"';
    const a = apply(value);
    expect(a.settingsFor(0, 1)).toBeUndefined();
    expect(a.not_applied.join()).toContain("privacy: file naming template");
    expect(apply(value, { folder: "C:\\out", remove_location: false }).settingsFor(0, 1)?.LR_tokens).toBe("{{com.adobe.GPS}}");
  });

  it.each(['tokens = "..\\\\x"', 'tokens = "a/{{image_name}}"', 'tokens = "{{image_name}}", tokenCustomString = "C:\\\\"'])("does not pass on a name that could leave the folder: %s", (naming) => {
    const a = apply(`format = "JPEG", renamingTokensOn = true, ${naming}`);
    expect(a.settingsFor(0, 1)).toBeUndefined();
    expect(a.not_applied.join()).toContain("could name a folder");
  });

  it("allows in the plugin the keys the engine may send", () => {
    const lua = readFileSync(fileURLToPath(new URL("../../plugin/LrC-AVG.lrplugin/Transfer.lua", import.meta.url)), "utf8");
    const list = lua.slice(lua.indexOf("local SETTINGS = {"), lua.indexOf("local function settingKeys"));
    expect([...list.matchAll(/\b(LR_\w+) =/g)].map((m) => m[1]).sort()).toEqual([...SETTING_KEYS].sort());
  });
});

describe("lr_export_photos with a preset", () => {
  const roots = () => [{ scope: "user" as const, dir: path.join(tmp, "presets") }];
  const put = (file: string, value: string, title?: string) => {
    mkdirSync(path.join(tmp, "presets", path.dirname(file)), { recursive: true });
    writeFileSync(path.join(tmp, "presets", file), text(value, title));
  };
  const run = (args: Record<string, unknown>, budget?: { now: () => number; ms: number }) => {
    const exportDir = path.join(tmp, "exports");
    lr.files.exportDir = exportDir;
    const call = (ctx: ToolContext) => exportPhotos({ ...ctx, deps: { ...ctx.deps, exportDir, exportPresetRoots: roots() } }, args as never, budget);
    return tools.call(call, undefined as never);
  };
  const refused = async (args: Record<string, unknown>) => run(args).then(() => { throw new Error("not refused"); }, toToolError);
  const uuids = ["SIM-LIB-2", "SIM-LIB-3"];

  it("finds it by name or folder/name, and refuses none or several with the choices", async () => {
    rmSync(path.join(tmp, "presets"), { recursive: true, force: true });
    put("A/web.lrtemplate", 'format = "JPEG"', "Web small");
    put("B/web.lrtemplate", 'format = "PNG"', "Web small");
    put("B/print.lrtemplate", 'format = "TIFF"', "Print");
    const folder = path.join(tmp, "out-find");
    const both = await refused({ uuids, folder, preset: "web small" });
    expect(both.code).toBe("PRESET_AMBIGUOUS");
    expect(both.message).toContain('"A/Web small" (user presets), "B/Web small" (user presets)');
    const none = await refused({ uuids, folder, preset: "web large" });
    expect(none.code).toBe("PRESET_NOT_FOUND");
    expect(none.message).toContain("Near names:");
    expect((await run({ uuids, folder, preset: "b/Web small" })).json).toMatchObject({ preset: { folder: "B" }, failed: [] });
    expect(lr.files.exports.at(-1)).toMatchObject({ format: "png" });
  });

  it("prints every choice in a form that picks it", async () => {
    rmSync(path.join(tmp, "presets"), { recursive: true, force: true });
    rmSync(path.join(tmp, "cat"), { recursive: true, force: true });
    put("x.lrtemplate", 'format = "JPEG"', "Dup");
    put("U/z.lrtemplate", 'format = "PNG"', "Dup");
    put("../cat/U/z.lrtemplate", 'format = "TIFF"', "Dup");
    const both = [...roots(), { scope: "catalog" as const, dir: path.join(tmp, "cat") }];
    const message = await findExportPreset(both, "Dup").then(() => "", (err: Error) => err.message);
    const choices = [...message.matchAll(/"([^"]+)" \((?:user|catalog) presets\)/g)].map((m) => m[1]!);
    expect(choices.sort()).toEqual(["/Dup", "catalog:U/Dup", "user:U/Dup"]);
    const picked = await Promise.all(choices.map(async (c) => (await findExportPreset(both, c)).preset.export_args.format));
    expect(picked.sort()).toEqual(["jpeg", "png", "tiff"]);
  });

  it("finds a preset the listing cuts off", async () => {
    for (let i = 0; i < MAX_TEMPLATES; i++) put(`A/${i}.lrtemplate`, 'format = "JPEG"', `Many ${i}`);
    put("Z/last.lrtemplate", 'format = "PNG"', "Last");
    expect((await findExportPreset(roots(), "Z/Last")).preset.export_args.format).toBe("png");
  });

  it("sends the settings photo by photo, and tells a continued call where the numbers go on", async () => {
    put("N/seq.lrtemplate", 'format = "JPEG", renamingTokensOn = true, tokens = "{{naming_sequenceNumber_1Digit}}", export_destinationType = "specificFolder", export_destinationPathPrefix = "C:\\\\nowhere"', "Seq");
    let t = 0;
    const out = await run({ uuids: [...uuids, "SIM-UUID"], folder: path.join(tmp, "out-seq"), preset: "Seq" }, { now: () => (t += 10), ms: 15 });
    expect(out.json).toMatchObject({ overridden: ["folder"], not_yet: expect.any(Array), next: expect.stringContaining("done_before = ") });
    const sent = lr.files.exports.slice(-((out.json["exported"] as unknown[]).length)).map((p) => (p["settings"] as Record<string, unknown>)["LR_initialSequenceNumber"]);
    expect(sent).toEqual(sent.map((_, i) => 1 + i));
  });

  it("goes on with the image number and total in a continued call", async () => {
    put("N/op.lrtemplate", 'format = "JPEG", renamingTokensOn = true, tokens = "{{naming_operationSequence_1Digit}}of{{naming_sequenceTotal_1Digit}}"', "Op");
    const all = [...uuids, "SIM-UUID"];
    const folder = path.join(tmp, "out-op");
    let t = 0;
    const before = lr.files.exports.length;
    const first = await run({ uuids: all, folder, preset: "Op", on_existing: "overwrite" }, { now: () => (t += 10), ms: 15 });
    await run({ uuids: first.json["not_yet"], folder, preset: "Op", on_existing: "overwrite", done_before: 2 });
    expect(lr.files.exports.slice(before).map((p) => (p["settings"] as Record<string, unknown>)["LR_tokens"])).toEqual(["1of3", "2of3", "3of3"]);
  });

  it.each(["overwrite", "skip"])("keeps every photo of a run whose names collide, across a continued call and another export between them too (%s)", async (on_existing) => {
    // The sim names a file after its photo, so two photos given one name stand for a preset's "custom text" template.
    put("N/same.lrtemplate", 'format = "JPEG"', "Same");
    for (const u of ["SIM-LIB-2", "SIM-LIB-3", "SIM-UUID"]) lr.library.find(u)!.filename = "Smith.NEF";
    const folder = path.join(tmp, `out-same-${on_existing}`);
    let t = 0;
    const first = await run({ uuids: ["SIM-LIB-2", "SIM-LIB-3", "SIM-UUID"], folder, preset: "Same", on_existing }, { now: () => (t += 10), ms: 15 });
    const left = first.json["not_yet"] as string[];
    const done = 3 - left.length;
    expect(done).toBeGreaterThan(1);
    expect(first.json["next"]).toContain(`done_before = ${done}`);
    await run({ uuids: ["SIM-LIB-2"], folder: path.join(tmp, `out-between-${on_existing}`), preset: "Same" });
    await run({ uuids: left, folder, preset: "Same", on_existing, done_before: done });
    expect(readdirSync(folder).map((f) => readFileSync(path.join(folder, f), "utf8")).sort()).toEqual(["export of SIM-LIB-2", "export of SIM-LIB-3", "export of SIM-UUID"]);
  });

  it("does not place a file from a plugin that ignores the settings", async () => {
    put("N/space.lrtemplate", 'format = "JPEG", export_colorSpace = "AdobeRGB"', "Space");
    lr.files.oldPlugin = true;
    const out = await run({ uuids: ["SIM-LIB-2"], folder: path.join(tmp, "out-old"), preset: "Space" });
    expect(out.json).toMatchObject({ exported: [], failed: [{ code: "PLUGIN_TOO_OLD" }] });
  });

  it("asks for format and folder without a preset, in the words of a required field", () => {
    const schema = FILE_DEFS.find((d) => d.name === "lr_export_photos")!.schema;
    const issues = schema.safeParse({ uuids: ["a"] }).error?.issues.map((i) => [i.path[0], i.message]);
    expect(issues).toEqual([["folder", "Invalid input: expected string, received undefined"], ["format", 'Invalid option: expected one of "jpeg"|"png"|"tiff"|"jxl"|"avif"|"original"']]);
    expect(schema.safeParse({ uuids: ["a"], preset: "x" }).success).toBe(true);
    expect(schema.safeParse({ uuids: ["a"], preset: "" }).success).toBe(false);
  });
});
