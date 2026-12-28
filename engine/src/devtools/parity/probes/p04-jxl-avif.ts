// P4 (issue #282): does an export started by the plugin write JPEG XL and AVIF, and which settings do they follow? The key
// names are Lightroom's own, as its preferences file on Jim's PC saves them for the Export dialog (AgExport_jxl_quality,
// AgExport_jxl_losslessQuality, AgExport_avif_quality, AgExport_export_bitDepthPNGJXL), tried with the LR_ prefix.

import { closeSync, openSync, readSync, statSync } from "node:fs";
import sharp from "sharp";
import type { ParityCheck } from "../check.js";
import { RAW, spike } from "../lab.js";

const SIZE = { LR_size_doConstrain: true, LR_size_resizeType: "longEdge", LR_size_maxWidth: 1600, LR_size_maxHeight: 1600, LR_size_units: "pixels", LR_export_colorSpace: "sRGB" };
const CASES: ReadonlyArray<[string, Record<string, unknown>]> = [
  ["JXL, nothing else", { LR_format: "JXL" }],
  ["JXL, quality 0.3", { LR_format: "JXL", LR_jxl_quality: 0.3 }],
  ["JXL, quality 0.95", { LR_format: "JXL", LR_jxl_quality: 0.95 }],
  ["JXL, LR_jpeg_quality 0.3", { LR_format: "JXL", LR_jpeg_quality: 0.3 }],
  ["JXL, lossless", { LR_format: "JXL", LR_jxl_losslessQuality: true }],
  ["JXL, 8 bit", { LR_format: "JXL", LR_jxl_quality: 0.95, LR_export_bitDepth: 8 }],
  ["JXL, 16 bit", { LR_format: "JXL", LR_jxl_quality: 0.95, LR_export_bitDepth: 16 }],
  ["JXL, Display P3", { LR_format: "JXL", LR_export_colorSpace: "DisplayP3" }],
  ["AVIF, nothing else", { LR_format: "AVIF" }],
  ["AVIF, quality 0.3", { LR_format: "AVIF", LR_avif_quality: 0.3 }],
  ["AVIF, quality 0.95", { LR_format: "AVIF", LR_avif_quality: 0.95 }],
  ["AVIF, LR_jpeg_quality 0.3", { LR_format: "AVIF", LR_jpeg_quality: 0.3 }],
  ["AVIF, Display P3", { LR_format: "AVIF", LR_export_colorSpace: "DisplayP3" }],
];

/** What a file is by its first bytes, whatever its name says. */
function kindOf(file: string): string {
  const b = Buffer.alloc(16);
  const fd = openSync(file, "r");
  readSync(fd, b, 0, 16, 0);
  closeSync(fd);
  if ((b[0] === 0xff && b[1] === 0x0a) || b.toString("latin1", 4, 8) === "JXL ") return "JPEG XL";
  if (b[0] === 0xff && b[1] === 0xd8) return "JPEG";
  return b.toString("latin1", 4, 8) === "ftyp" ? `ISO media, ${b.toString("latin1", 8, 12)}` : b.toString("hex");
}

export const check: ParityCheck = {
  title: "exports as JPEG XL and AVIF",
  issues: [282],
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    for (const [name, settings] of CASES) {
      await kit.step(name, async () => {
        const answer = await spike(kit, "export", { photo_uuid: photo!.uuid, settings: { ...SIZE, ...settings } });
        const files = Array.isArray(answer["files"]) ? (answer["files"] as string[]) : [];
        const file = files[0];
        const meta = file ? await sharp(file).metadata().then((m) => ({ format: m.format, width: m.width, height: m.height, bits: m.bitsPerSample ?? m.depth, icc: m.icc?.toString("latin1").match(/Display P3|sRGB/)?.[0] ?? null }), (e: unknown) => String(e).slice(0, 80)) : null;
        kit.finding(name, { error: answer["error"], files: files.length, extension: file?.split(".").at(-1), kind: file && kindOf(file), bytes: file && statSync(file).size, meta });
        return { checks: {}, detail: null };
      });
    }
  },
};
