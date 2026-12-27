// What lr_export_photos can do of a Lightroom export preset (GitHub issue #309, lr_list_export_presets): its arguments
// that ask for the same, and every setting it has no argument for, named so that the user is told. The key names are those
// Lightroom writes into its own preset files (lrtemplate.ts reads them), the settings of LrExportSession without "LR_"; the
// type checks and the Hard Drive service are upstream's [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin/
// LightroomMCP.lrplugin/ExportPresets.lua:17-345 and ExportSettings.lua:26-90], rewritten. What Lightroom itself does with
// a preset is [unverified]: nothing here is sent to it.

import path from "node:path";
import type { LuaTable, LuaValue } from "./lrtemplate.js";
import type { OnExisting } from "./files.js";

export type ExportPresetArgs = {
  format: "jpeg" | "png" | "tiff" | "original";
  folder?: string;
  quality?: number;
  bit_depth?: 8 | 16;
  long_edge?: number;
  width?: number;
  height?: number;
  on_existing?: OnExisting;
  remove_location?: boolean;
};
/** `important_losses`: what changes the picture (watermark, size, colour space); `privacy_losses`: what the preset keeps out of the file and this export would leave in; each only when there are any. */
export type Usable = { usable: true; export_args: ExportPresetArgs; folder_needed?: string; important_losses?: string[]; privacy_losses?: string[]; not_carried: string[] };
/** The settings with no argument, by what losing them means (issue #327). */
type Losses = { important: string[]; privacy: string[]; other: string[] };
export type Verdict = Usable | { usable: false; reason: string };

const HARD_DRIVE = "com.adobe.ag.export.file";
const FORMATS: Record<string, ExportPresetArgs["format"]> = { JPEG: "jpeg", PNG: "png", TIFF: "tiff", ORIGINAL: "original" };
/** lr_export_photos' largest edge (defs-files.ts `pixels`). */
const MAX_PIXELS = 65_000;

const TYPES: Record<string, readonly string[]> = {
  string: [
    "format", "tokens", "size_resizeType", "size_units", "size_resolutionUnits", "export_colorSpace", "export_destinationType", "export_destinationPathPrefix",
    "export_destinationPathSuffix", "collisionHandling", "embeddedMetadataOption", "metadata_keywordOptions", "extensionCase", "export_postProcessing", "outputSharpeningMedia",
  ],
  number: ["jpeg_quality", "jpeg_limitSize", "export_bitDepth", "size_maxWidth", "size_maxHeight", "size_megapixels", "size_percentage", "size_resolution", "outputSharpeningLevel"],
  boolean: [
    "size_doConstrain", "size_doNotEnlarge", "jpeg_useLimitSize", "renamingTokensOn", "export_useSubfolder", "export_useParentFolder", "outputSharpeningOn", "useWatermark",
    "removeLocationMetadata", "removeFaceMetadata", "minimizeEmbeddedMetadata", "includeVideoFiles", "reimportExportedPhoto",
  ],
};
/** Settings of another setting's (read with it below), of another format, or that change nothing in the file. */
const QUIET = new Set([
  ...Object.values(TYPES).flat(),
  "exportServiceProvider", "exportServiceProviderTitle", "export_videoFileHandling", "contentCredentials_include_status", "tiff_compressionMethod", "watermarking_id",
  "initialSequenceNumber", "tokenCustomString", "tokensArchivedToString2", "size_userWantsConstrain", "markedPresets", "selectedTextFontFamily", "selectedTextFontSize",
  "reimport_stackWithOriginal", "reimport_stackWithOriginal_position", "includeFaceTagsAsKeywords", "includeFaceTagsInIptc", "export_videoFormat", "export_videoPreset",
  "export_externalEditingApp", "contentCredentials_include_producer", "contentCredentials_include_editsAndActivity", "contentCredentials_include_connectedAccounts",
]);

/** Text from a preset file, on one line and at most `max` characters: other programs wrote it, and an AI reads it. */
export const clip = (text: string, max = 120): string => {
  const line = text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max)}...` : line;
};

function wrongType(s: LuaTable): string | null {
  for (const [type, keys] of Object.entries(TYPES)) {
    const bad = keys.find((k) => {
      const v = s.get(k);
      return v !== undefined && (typeof v !== type || (type === "number" && !Number.isFinite(v)));
    });
    if (bad !== undefined) return `its setting ${bad} is not ${type === "boolean" ? "true or false" : `a ${type}`}`;
  }
  const q = s.get("jpeg_quality");
  return typeof q === "number" && (q < 0 || q > 1) ? "its setting jpeg_quality is not between 0 and 1" : null;
}

/** The resize as arguments, or what it is in words when there are none for it. */
function resize(s: LuaTable): Partial<ExportPresetArgs> | string {
  const type = s.get("size_resizeType");
  const units = s.get("size_units") ?? "pixels";
  const [w, h] = [s.get("size_maxWidth"), s.get("size_maxHeight")];
  const fits = (v: LuaValue): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_PIXELS;
  if (type === "megapixels") return `${String(s.get("size_megapixels"))} megapixels`;
  if (type === "percentage") return `${String(s.get("size_percentage"))} %`;
  if (units === "pixels" && fits(w) && fits(h)) {
    if (type === "wh") return { width: w, height: h };
    // Which of the two Lightroom reads for the long edge is [unverified], so they must agree, as in the plugin's own export (Transfer.lua).
    if (type === "longEdge" && w === h) return { long_edge: w };
  }
  return clip(`${String(type)} ${String(w)} x ${String(h)} ${String(units)}`);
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

/** The settings of an image file (not "original") that lr_export_photos has no argument for. */
function imageExtras(s: LuaTable, format: string, resized: Partial<ExportPresetArgs> | string | null, { important, other: out }: Losses): void {
  const text = (key: string): string => clip(String(s.get(key) ?? "unset"));
  if (typeof resized === "string") important.push(`resize to ${resized} (without long_edge or width and height the export is full size)`);
  if (resized !== null && s.get("size_doNotEnlarge") === true) out.push("do not enlarge smaller photos");
  if (s.get("size_resolution") !== undefined) out.push(`resolution ${text("size_resolution")} per ${s.get("size_resolutionUnits") === "cm" ? "cm" : "inch"}`);
  if (s.get("export_colorSpace") !== undefined && s.get("export_colorSpace") !== "sRGB") important.push(`colour space ${text("export_colorSpace")} (lr_export_photos writes sRGB)`);
  if (s.get("outputSharpeningOn") === true) out.push(`output sharpening (${text("outputSharpeningMedia")}, level ${text("outputSharpeningLevel")})`);
  if (s.get("useWatermark") === true) important.push("watermark");
  if (format === "JPEG" && s.get("jpeg_useLimitSize") === true) out.push(`file size limit of ${text("jpeg_limitSize")} KB`);
  const depth = s.get("export_bitDepth");
  if ((format === "PNG" || format === "TIFF") && depth !== undefined && depth !== 8 && depth !== 16) out.push(`${text("export_bitDepth")} bits per channel (8 without bit_depth)`);
  const compression = s.get("tiff_compressionMethod");
  if (format === "TIFF" && typeof compression === "string" && !/none$/i.test(compression)) out.push(`TIFF compression ${clip(compression)}`);
}

/** The settings of any file that lr_export_photos has no argument for. */
function fileExtras(s: LuaTable, format: string, { privacy, other: out }: Losses): void {
  const text = (key: string): string => clip(String(s.get(key) ?? "unset"));
  if (s.get("renamingTokensOn") === true) out.push(`file naming template "${text("tokens")}"`);
  if (s.get("extensionCase") === "uppercase") out.push("uppercase file extension");
  const all = s.get("embeddedMetadataOption");
  if (all !== undefined && all !== "all") privacy.push(`metadata limited to ${text("embeddedMetadataOption")} (lr_export_photos writes all of it)`);
  else if (all === undefined && s.get("minimizeEmbeddedMetadata") === true) privacy.push("minimal metadata (lr_export_photos writes all of it)");
  // The SDK Guide's metadata properties name no key for person info, so it cannot be carried; the original file is copied as it is.
  if (s.get("removeFaceMetadata") === true) privacy.push("remove person info");
  if (format === "ORIGINAL" && s.get("removeLocationMetadata") === true) privacy.push("remove the location (the original file keeps it)");
  if (s.get("metadata_keywordOptions") === "lightroomHierarchical") out.push("keywords written as a hierarchy");
  const credentials = s.get("contentCredentials_include_status");
  if (credentials !== undefined && credentials !== "exclude") out.push("content credentials");
  if (s.get("includeVideoFiles") === true || s.get("export_videoFileHandling") === "include") out.push("include video files");
  if (s.get("reimportExportedPhoto") === true) out.push("add the exported files to the catalog");
  const after = s.get("export_postProcessing");
  if (after !== undefined && after !== "doNothing") out.push(`after the export: ${text("export_postProcessing")}`);
  const collision = s.get("collisionHandling");
  if (collision !== undefined && !isOnExisting(collision)) out.push(collision === "ask" ? "ask what to do with a file already there (without on_existing the new file is renamed)" : `files already there: ${text("collisionHandling")}`);
  // A format's own settings start with its name ("DNG_embedRAW"); those of another format do nothing here, nor does one that is off.
  const ofAnother = (key: string): boolean => (/^(jpeg|png|tiff|dng|psd|jxl|avif)_/i.exec(key)?.[1]?.toUpperCase() ?? format) !== format;
  const others = [...s].filter(([, v]) => v !== false && v !== undefined).map(([k]) => String(k)).filter((k) => !QUIET.has(k) && !ofAnother(k));
  if (others.length > 0) out.push(`other settings: ${others.slice(0, 10).map((k) => clip(k, 60)).join(", ")}${others.length > 10 ? ` and ${others.length - 10} more` : ""}`);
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
  const [quality, depth, collision] = [s.get("jpeg_quality"), s.get("export_bitDepth"), s.get("collisionHandling")];
  const export_args: ExportPresetArgs = {
    format,
    ...("folder" in dest ? dest : {}),
    ...(format === "jpeg" && typeof quality === "number" ? { quality: Math.max(1, Math.round(quality * 100)) } : {}),
    ...((format === "png" || format === "tiff") && (depth === 8 || depth === 16) ? { bit_depth: depth } : {}),
    ...(resized !== null && typeof resized !== "string" ? resized : {}),
    ...(isOnExisting(collision) ? { on_existing: collision } : {}),
    ...(format !== "original" && typeof s.get("removeLocationMetadata") === "boolean" ? { remove_location: s.get("removeLocationMetadata") as boolean } : {}),
  };
  const losses: Losses = { important: [], privacy: [], other: [] };
  if (format !== "original") imageExtras(s, name, resized, losses);
  fileExtras(s, name, losses);
  const { important, privacy, other } = losses;
  return {
    usable: true,
    export_args,
    ...("folder_needed" in dest ? dest : {}),
    ...(important.length > 0 ? { important_losses: important } : {}),
    ...(privacy.length > 0 ? { privacy_losses: privacy } : {}),
    not_carried: other,
  };
}
