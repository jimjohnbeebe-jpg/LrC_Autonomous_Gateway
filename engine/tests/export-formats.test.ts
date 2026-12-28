// JPEG XL and AVIF in lr_export_photos (GitHub issue #282): what reaches the plugin, that a file of another type is never
// placed, and what a preset of those formats gives.

import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { exportPresetArgs } from "../src/library/export-preset-args.js";
import { applyPreset, type GivenArgs } from "../src/library/export-preset-apply.js";
import { fileRows, writtenFormat } from "../src/library/index.js";
import { parseTemplate, type LuaTable } from "../src/library/lrtemplate.js";
import { FILE_DEFS } from "../src/mcp/defs-files.js";
import { exportPhotos, type ExportPhotosArgs } from "../src/mcp/tools-export.js";
import type { ToolContext } from "../src/mcp/tools-shared.js";
import { lr, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const run = async (args: Partial<ExportPhotosArgs>) => {
  const exportDir = path.join(tmp, "exports");
  lr.files.exportDir = exportDir;
  const asked = { uuids: ["SIM-LIB-2"], folder: path.join(tmp, "out"), ...args };
  return (await tools.call((ctx: ToolContext) => exportPhotos({ ...ctx, deps: { ...ctx.deps, exportDir } }, asked), undefined as never)).json;
};
const failedOf = (j: Record<string, unknown>) => j["failed"] as Array<{ code: string; message: string }>;
const picture = () => sharp({ create: { width: 30, height: 40, channels: 3, background: "red" } });

describe("the new formats", () => {
  it("send what applies to them, and place the file", async () => {
    await run({ format: "jxl", quality: 95, bit_depth: 8 });
    await run({ format: "jxl", quality: 95, lossless: true });
    await run({ format: "avif", quality: 40, bit_depth: 16 });
    const seen = lr.files.exports.map(({ photo_uuid: _uuid, ...rest }) => rest);
    expect(seen).toEqual([{ format: "jxl", quality: 95, bit_depth: 8 }, { format: "jxl", lossless: true }, { format: "avif", quality: 40 }]);
    expect(readdirSync(path.join(tmp, "out")).map((n) => path.extname(n)).sort()).toEqual([".avif", ".jxl", ".jxl"]);
  });

  it("place nothing when Lightroom wrote another type, name its version and do not ask for the other photos", async () => {
    lr.files.oldFormats = true;
    const j = await run({ uuids: ["SIM-LIB-2", "SIM-LIB-3"], format: "jxl" });
    expect(failedOf(j).map((f) => f.code)).toEqual(["FEATURE_UNAVAILABLE", "FEATURE_UNAVAILABLE"]);
    expect(failedOf(j)[0]?.message).toMatch(/JPEG XL export is not available with Lightroom \d/);
    expect(lr.files.exports).toHaveLength(1);
    expect(existsSync(path.join(tmp, "out"))).toBe(false);
  });

  it("say that the plugin is too old when it does not know them", async () => {
    lr.files.oldPlugin = true;
    expect(failedOf(await run({ format: "avif" }))[0]).toMatchObject({ code: "PLUGIN_TOO_OLD", message: expect.stringContaining("does not know AVIF") });
  });

  it("are told by the first bytes, not the name", async () => {
    const file = (name: string, data: Buffer) => {
      writeFileSync(path.join(tmp, name), data);
      return path.join(tmp, name);
    };
    const box = Buffer.from([0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a, 1]);
    const files = [file("a.bin", box), file("b.jpg", Buffer.from([0xff, 0x0a, 1])), file("c.bin", await picture().avif().toBuffer()), file("d.jxl", await picture().jpeg().toBuffer()), file("e.avif", Buffer.alloc(0)), path.join(tmp, "none")];
    expect(await Promise.all(files.map(writtenFormat))).toEqual(["jxl", "jxl", "avif", null, null, null]);
  });

  it("have an AVIF's size in the export record, and none for a JPEG XL", async () => {
    writeFileSync(path.join(tmp, "a.avif"), await picture().avif().toBuffer());
    writeFileSync(path.join(tmp, "a.jxl"), "x");
    const rows = await fileRows(["a.avif", "a.jxl"].map((n) => ({ file: path.join(tmp, n), status: "written" as const })));
    expect(rows.map((r) => [r.format, r.width, r.height])).toEqual([["avif", 30, 40], ["jxl", null, null]]);
  });

  it("refuse lossless where it would not be true", async () => {
    const ok = (args: object) => FILE_DEFS.find((d) => d.name === "lr_export_photos")?.schema.safeParse({ uuids: ["a"], folder: path.join(tmp, "out"), ...args }).success;
    expect(["jxl", "png", "tiff", "original"].map((format) => ok({ format, lossless: true }))).toEqual([true, true, true, true]);
    expect([ok({ format: "jpeg", lossless: true }), ok({ format: "avif", lossless: true }), ok({ format: "avif", lossless: false })]).toEqual([false, false, true]);
  });
});

describe("a preset of a new format", () => {
  const apply = (value: string, given: GivenArgs = {}) => {
    const t = parseTemplate(Buffer.from(`s = { title = "P", type = "Export", value = { ${value} } }`));
    const v = exportPresetArgs(t);
    if (!v.usable) throw new Error(v.reason);
    return applyPreset(t.get("value") as LuaTable, v, { folder: "C:\\out", ...given });
  };

  it("gives its own quality, not the JPEG's, or lossless and the bit depth", () => {
    expect(apply('format = "AVIF", avif_quality = 0.7, jpeg_quality = 0.2').args).toEqual({ format: "avif", folder: "C:\\out", quality: 70 });
    const a = apply('format = "JXL", jxl_quality = 0.7, jxl_losslessQuality = true, export_bitDepth = 16');
    expect(a.args).toEqual({ format: "jxl", folder: "C:\\out", lossless: true, bit_depth: 16 });
    expect(a.applied).toEqual(expect.arrayContaining(["format jxl", "lossless", "16 bits per channel"]));
    expect(a.not_applied.join()).not.toContain("jxl_");
  });

  it("is not lossless when a quality is asked for, and says so", () => {
    const a = apply('format = "JXL", jxl_losslessQuality = true', { quality: 80 });
    expect(a.args).toEqual({ format: "jxl", folder: "C:\\out", quality: 80 });
    expect(a.overridden).toEqual(["lossless"]);
  });

  it("is refused with a quality out of range", () => {
    expect(() => apply('format = "JXL", jxl_quality = 7')).toThrow("jxl_quality is not between 0 and 1");
  });
});
