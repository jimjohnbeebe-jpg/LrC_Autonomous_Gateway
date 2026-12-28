// A Lightroom export preset as lr_export_photos reads it (GitHub issues #309 and #351): the arguments that ask for the same,
// what else of it the `preset` argument passes on (export-preset-settings.ts), and what neither carries, named so that the
// user is told. The key names are those Lightroom writes into its own preset files (lrtemplate.ts reads them), the settings
// of LrExportSession without "LR_"; the type checks and the Hard Drive service are upstream's [upstream claim:
// Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/ExportPresets.lua:17-345 and ExportSettings.lua:26-90],
// rewritten.

import path from "node:path";
import type { CommandPayloads } from "../bridge/index.js";
import type { LuaTable, LuaValue } from "./lrtemplate.js";
import type { OnExisting } from "./files.js";
import { TYPES, clip, fitsPixels, presetSettings } from "./export-preset-settings.js";

export { clip };

export type ExportPresetArgs = {
  format: CommandPayloads["export_photo"]["format"];
  folder?: string;
  quality?: number;
  lossless?: boolean;
  bit_depth?: 8 | 16;
  long_edge?: number;
  width?: number;
  height?: number;
  on_existing?: OnExisting;
  remove_location?: boolean;
};
/**
 * `preset_only`: what lr_export_photos carries only when given `preset`, not through `export_args`. `important_losses` (what
 * changes the picture), `privacy_losses` (what the preset keeps out of the file and the export would leave in) and
 * `not_carried` (the rest) are not carried either way; the lists are there only when there are any.
 */
export type Usable = { usable: true; export_args: ExportPresetArgs; folder_needed?: string; preset_only?: string[]; important_losses?: string[]; privacy_losses?: string[]; not_carried: string[] };
export type Verdict = Usable | { usable: false; reason: string };

const HARD_DRIVE = "com.adobe.ag.export.file";
const FORMATS: Record<string, ExportPresetArgs["format"]> = { JPEG: "jpeg", PNG: "png", TIFF: "tiff", JXL: "jxl", AVIF: "avif", ORIGINAL: "original" };

/**
 * The quality setting of each format that has one. The two new ones are LrExportSession's names without "LR_", as the others
 * are; that Lightroom's own preset files write them so is [inference] (issue #282).
 */
const QUALITY: Partial<Record<ExportPresetArgs["format"], string>> = { jpeg: "jpeg_quality", jxl: "jxl_quality", avif: "avif_quality" };

function wrongType(s: LuaTable): string | null {
  for (const [type, keys] of Object.entries(TYPES)) {
    const bad = keys.find((k) => {
      const v = s.get(k);
      return v !== undefined && (typeof v !== type || (type === "number" && !Number.isFinite(v)));
    });
    if (bad !== undefined) return `its setting ${bad} is not ${type === "boolean" ? "true or false" : `a ${type}`}`;
  }
  const outside = Object.values(QUALITY).find((k) => {
    const q = s.get(k);
    return typeof q === "number" && (q < 0 || q > 1);
  });
  return outside !== undefined ? `its setting ${outside} is not between 0 and 1` : null;
}

/** The resize as arguments, or what it is in words when there are none for it. */
export function resize(s: LuaTable): Partial<ExportPresetArgs> | string {
  const type = s.get("size_resizeType");
  const units = s.get("size_units") ?? "pixels";
  const [w, h] = [s.get("size_maxWidth"), s.get("size_maxHeight")];
  if (type === "megapixels") return `${String(s.get("size_megapixels"))} megapixels`;
  if (type === "percentage") return `${String(s.get("size_percentage"))} %`;
  if (units === "pixels" && fitsPixels(w) && fitsPixels(h)) {
    if (type === "wh") return { width: w, height: h };
    // Which of the two Lightroom reads for the long edge is [unverified], so they must agree, as in the plugin's own export (Transfer.lua).
    if (type === "longEdge" && w === h) return { long_edge: w };
  }
  return clip(`${String(type)} ${String(w)} x ${String(h)} ${String(units)}`);
}

/** The quality, bit depth and resize arguments the preset gives for a file of `format`, which need not be its own. */
export function pictureArgs(s: LuaTable, format: ExportPresetArgs["format"]): Partial<ExportPresetArgs> {
  const key = QUALITY[format];
  const [quality, depth] = [key !== undefined ? s.get(key) : undefined, s.get("export_bitDepth")];
  const lossless = format === "jxl" && s.get("jxl_losslessQuality") === true;
  const resized = format !== "original" && s.get("size_doConstrain") === true ? resize(s) : null;
  return {
    ...(lossless ? { lossless } : typeof quality === "number" ? { quality: Math.max(1, Math.round(quality * 100)) } : {}),
    ...((format === "png" || format === "tiff" || format === "jxl") && (depth === 8 || depth === 16) ? { bit_depth: depth } : {}),
    ...(resized !== null && typeof resized !== "string" ? resized : {}),
  };
}

/** The folder a "specific folder" preset writes to, or why `folder` must come from the user. */
function destination(s: LuaTable): { folder: string } | { folder_needed: string } {
  const type = s.get("export_destinationType");
  const sub = s.get("export_useSubfolder") === true ? String(s.get("export_destinationPathSuffix") ?? "") : "";
  if (type !== "specificFolder" || s.get("export_useParentFolder") === true) {
    const where: Record<string, string> = { chooseLater: "asks for the folder at each export", sourceFolder: "writes into each original's own folder", tempFolder: "writes into a temporary folder" };
    const what = where[String(type)] ?? `writes to "${clip(String(type))}"`;
    return { folder_needed: `The preset ${what}${sub ? `, subfolder "${clip(sub)}"` : ""}: ask the user for the folder.` };
  }
  const prefix = String(s.get("export_destinationPathPrefix") ?? "");
  const odd = /\p{Cc}/u.test(prefix + sub) || prefix.length + sub.length > 1000;
  // A drive or share: a preset made on a Mac ("/Users/...") names no folder here.
  if (!/^(?:[A-Za-z]:[\\/]|\\\\[^\\/])/.test(prefix) || odd) return { folder_needed: `The preset's folder is not a Windows path ("${clip(prefix)}"): ask the user for the folder.` };
  return { folder: sub ? path.win32.join(prefix, sub) : prefix };
}

const isOnExisting = (v: LuaValue): v is OnExisting => v === "rename" || v === "overwrite" || v === "skip";

/** An export preset file's table (lrtemplate.ts) as lr_export_photos' arguments. */
export function exportPresetArgs(preset: LuaTable): Verdict {
  const no = (reason: string): Verdict => ({ usable: false, reason });
  const s = preset.get("value");
  if (preset.get("type") !== "Export" || !(s instanceof Map)) return no("It is not an export preset.");
  const service = s.get("exportServiceProvider");
  if (service !== undefined && service !== HARD_DRIVE) {
    const title = s.get("exportServiceProviderTitle");
    return no(`It exports through ${clip(String(typeof title === "string" ? title : service))}, not to the hard drive: run it in Lightroom (File > Export).`);
  }
  const wrong = wrongType(s);
  if (wrong !== null) return no(`It cannot be read safely: ${wrong}.`);
  const name = s.get("format");
  if (typeof name !== "string") return no("It names no file format.");
  const format = Object.hasOwn(FORMATS, name) ? FORMATS[name] : undefined;
  if (format === undefined) return no(`lr_export_photos cannot write its format, ${clip(name)}.`);
  const resized = format !== "original" && s.get("size_doConstrain") === true ? resize(s) : null;
  const dest = destination(s);
  const collision = s.get("collisionHandling");
  const export_args: ExportPresetArgs = {
    format,
    ...("folder" in dest ? dest : {}),
    ...pictureArgs(s, format),
    ...(isOnExisting(collision) ? { on_existing: collision } : {}),
    ...(format !== "original" && typeof s.get("removeLocationMetadata") === "boolean" ? { remove_location: s.get("removeLocationMetadata") as boolean } : {}),
  };
  const { carried, important, privacy, other } = presetSettings(s, name, resized);
  const only = carried.flatMap((c) => (c.text !== undefined ? [c.text] : []));
  return {
    usable: true,
    export_args,
    ...("folder_needed" in dest ? dest : {}),
    ...(only.length > 0 ? { preset_only: only } : {}),
    ...(important.length > 0 ? { important_losses: important } : {}),
    ...(privacy.length > 0 ? { privacy_losses: privacy } : {}),
    not_carried: other,
  };
}
