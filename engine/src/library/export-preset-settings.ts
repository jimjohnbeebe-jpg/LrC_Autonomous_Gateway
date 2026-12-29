// Which settings of a Lightroom export preset lr_export_photos passes to Lightroom (GitHub issue #351), and which it
// cannot, in words. The keys are a preset file's, sent as "LR_..." export settings: the names, types and values are those
// of the SDK Guide's export settings properties (Lightroom Classic SDK 16.1, chapter 3). Those tried from a
// plug-in's export, and what the files held: docs\reports\phase11\EXPORT-PRESETS-351.md; the others are [unverified].

import type { LuaTable, LuaValue } from "./lrtemplate.js";

/** The only export settings a preset may put into the payload; plugin\LrC-AVG.lrplugin\Transfer.lua holds the same list. */
export const SETTING_KEYS = [
  "LR_renamingTokensOn", "LR_tokens", "LR_tokenCustomString", "LR_initialSequenceNumber", "LR_extensionCase",
  "LR_export_colorSpace", "LR_export_bitDepth", "LR_outputSharpeningOn", "LR_outputSharpeningMedia", "LR_outputSharpeningLevel",
  "LR_embeddedMetadataOption", "LR_minimizeEmbeddedMetadata", "LR_removeFaceMetadata", "LR_metadata_keywordOptions",
  "LR_size_doConstrain", "LR_size_resizeType", "LR_size_megapixels", "LR_size_maxWidth", "LR_size_maxHeight",
  "LR_size_doNotEnlarge", "LR_size_resolution", "LR_size_resolutionUnits", "LR_jpeg_useLimitSize", "LR_jpeg_limitSize",
  "LR_tiff_compressionMethod", "LR_useWatermark", "LR_watermarking_id",
] as const;
export type Settings = Partial<Record<(typeof SETTING_KEYS)[number], string | number | boolean>>;

/** One setting that is passed on: its words and keys; `by` is the lr_export_photos argument that replaces it. */
export type Carried = { text?: string; set: Settings; by?: "size" | "quality" | "place" | "color" };
/** `important`: another picture; `privacy`: the file would hold more than the preset lets through; `other`: the rest. */
export type Mapped = { carried: Carried[]; important: string[]; privacy: string[]; other: string[] };

/** The settings lrtemplate.ts must give with these types (export-preset-args.ts wrongType). */
export const TYPES: Record<string, readonly string[]> = {
  string: [
    "format", "tokens", "size_resizeType", "size_units", "size_resolutionUnits", "export_colorSpace", "export_destinationType", "export_destinationPathPrefix",
    "export_destinationPathSuffix", "collisionHandling", "embeddedMetadataOption", "metadata_keywordOptions", "extensionCase", "export_postProcessing", "outputSharpeningMedia",
  ],
  number: ["jpeg_quality", "jxl_quality", "avif_quality", "jpeg_limitSize", "export_bitDepth", "size_maxWidth", "size_maxHeight", "size_megapixels", "size_percentage", "size_resolution", "outputSharpeningLevel"],
  boolean: [
    "size_doConstrain", "size_doNotEnlarge", "jpeg_useLimitSize", "jxl_losslessQuality", "renamingTokensOn", "export_useSubfolder", "export_useParentFolder", "outputSharpeningOn", "useWatermark",
    "removeLocationMetadata", "removeFaceMetadata", "minimizeEmbeddedMetadata", "includeVideoFiles", "reimportExportedPhoto",
  ],
};
/** Settings of another setting's (read with it), of another format, or that change nothing in the file. */
const QUIET = new Set([
  ...Object.values(TYPES).flat(),
  "exportServiceProvider", "exportServiceProviderTitle", "export_videoFileHandling", "contentCredentials_include_status", "tiff_compressionMethod", "watermarking_id",
  "initialSequenceNumber", "tokenCustomString", "tokensArchivedToString2", "size_userWantsConstrain", "markedPresets", "selectedTextFontFamily", "selectedTextFontSize",
  "reimport_stackWithOriginal", "reimport_stackWithOriginal_position", "includeFaceTagsAsKeywords", "includeFaceTagsInIptc", "export_videoFormat", "export_videoPreset",
  "export_externalEditingApp", "contentCredentials_include_producer", "contentCredentials_include_editsAndActivity", "contentCredentials_include_connectedAccounts",
]);

/** lr_export_photos' largest edge (defs-files.ts `pixels`). */
export const MAX_PIXELS = 65_000;

/** Text from a preset file, on one line and at most `max` characters: other programs wrote it, and an AI reads it. */
export const clip = (text: string, max = 120): string => {
  const line = text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max)}...` : line;
};

const shown = (s: LuaTable, key: string): string => clip(String(s.get(key) ?? "unset"));
export const fitsPixels = (v: LuaValue): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_PIXELS;
const whole = (v: LuaValue): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const oneOf = <T extends string>(v: LuaValue, values: readonly T[]): v is T => (values as readonly LuaValue[]).includes(v);
/** A naming text that cannot name a folder: no separator, drive colon, "..", or control character. */
export const safeNameText = (v: LuaValue): v is string => typeof v === "string" && v.length <= 500 && !/[\\/:\p{Cc}]|\.\./u.test(v);

/** A resize the arguments cannot say (`resized` is export-preset-args.ts' words for it). */
function sizing(s: LuaTable, resized: string | object | null, m: Mapped): void {
  if (typeof resized === "string") {
    const type = s.get("size_resizeType");
    const pixels = (s.get("size_units") ?? "pixels") === "pixels";
    const [mp, edge] = [s.get("size_megapixels"), s.get("size_maxHeight")];
    const set = (more: Settings): Settings => ({ LR_size_doConstrain: true, ...more });
    if (type === "megapixels" && typeof mp === "number" && mp > 0 && mp <= 1000) m.carried.push({ text: `resize to ${mp} megapixels`, set: set({ LR_size_resizeType: "megapixels", LR_size_megapixels: mp }), by: "size" });
    // The long and short edge are held by LR_size_maxHeight (SDK Guide, image sizing properties).
    else if ((type === "shortEdge" || type === "longEdge") && pixels && fitsPixels(edge)) m.carried.push({ text: `resize: ${type === "shortEdge" ? "short" : "long"} edge ${edge} pixels`, set: set({ LR_size_resizeType: type, LR_size_maxWidth: edge, LR_size_maxHeight: edge }), by: "size" });
    else {
      m.important.push(`resize to ${resized} (without long_edge or width and height the export is full size)`);
      return;
    }
  }
  if (resized !== null && s.get("size_doNotEnlarge") === true) m.carried.push({ text: "do not enlarge smaller photos", set: { LR_size_doNotEnlarge: true } });
}

function picture(s: LuaTable, format: string, m: Mapped): void {
  const res = s.get("size_resolution");
  if (typeof res === "number" && res > 0 && res <= 100_000) {
    const units = s.get("size_resolutionUnits") === "cm" ? "cm" : "inch";
    m.carried.push({ text: `resolution ${res} per ${units}`, set: { LR_size_resolution: res, LR_size_resolutionUnits: units } });
  }
  const space = s.get("export_colorSpace");
  if (space !== undefined && space !== "sRGB") {
    // The guide lists sRGB, AdobeRGB and ProPhotoRGB; "DisplayP3" is Lightroom's own preset files' name (EXPORT-PRESETS-351.md).
    if (oneOf(space, ["AdobeRGB", "ProPhotoRGB", "DisplayP3"])) m.carried.push({ text: `colour space ${space}`, set: { LR_export_colorSpace: space }, by: "color" });
    else m.important.push(`colour space ${shown(s, "export_colorSpace")} (lr_export_photos writes sRGB unless color_space names another)`);
  }
  if (s.get("outputSharpeningOn") === true) {
    const [media, level] = [s.get("outputSharpeningMedia"), s.get("outputSharpeningLevel")];
    const text = `output sharpening (${shown(s, "outputSharpeningMedia")}, level ${shown(s, "outputSharpeningLevel")})`;
    if (oneOf(media, ["screen", "matte", "glossy"]) && (level === 1 || level === 2 || level === 3)) m.carried.push({ text, set: { LR_outputSharpeningOn: true, LR_outputSharpeningMedia: media, LR_outputSharpeningLevel: level } });
    else m.other.push(text);
  }
  if (s.get("useWatermark") === true) {
    const id = s.get("watermarking_id");
    if (typeof id === "string" && id !== "" && id.length <= 200) m.carried.push({ text: "watermark (sent by its id; the built-in copyright one was seen drawn, one you made yourself is not yet confirmed: look at a file)", set: { LR_useWatermark: true, LR_watermarking_id: id } });
    else m.important.push("watermark (the preset names none)");
  }
  formatSettings(s, format, m);
}

function formatSettings(s: LuaTable, format: string, m: Mapped): void {
  if (format === "JPEG" && s.get("jpeg_useLimitSize") === true) {
    const kb = s.get("jpeg_limitSize");
    const text = `file size limit of ${shown(s, "jpeg_limitSize")} KB (a target: a file Lightroom cannot make that small ends above it)`;
    if (whole(kb) && kb > 0) m.carried.push({ text, set: { LR_jpeg_useLimitSize: true, LR_jpeg_limitSize: kb }, by: "quality" });
    else m.other.push(text);
  }
  const depth = s.get("export_bitDepth");
  if (["PNG", "TIFF", "JXL"].includes(format) && depth !== undefined && depth !== 8 && depth !== 16) m.other.push(`${shown(s, "export_bitDepth")} bits per channel (${format === "JXL" ? 16 : 8} without bit_depth)`);
  const compression = s.get("tiff_compressionMethod");
  if (format === "TIFF" && typeof compression === "string") {
    // Lightroom's own files write "..._none" too; the guide's spelling is sent.
    const value = ["compressionMethod_None", "compressionMethod_LZW", "compressionMethod_ZIP"].find((v) => v.toLowerCase() === compression.toLowerCase());
    if (value === undefined) m.other.push(`TIFF compression ${clip(compression)}`);
    else m.carried.push({ ...(value.endsWith("None") ? {} : { text: `TIFF compression ${value.slice(18)}` }), set: { LR_tiff_compressionMethod: value } });
  }
}

function naming(s: LuaTable, m: Mapped): void {
  const extension = s.get("extensionCase");
  if (oneOf(extension, ["lowercase", "uppercase"])) m.carried.push({ ...(extension === "uppercase" ? { text: "uppercase file extension" } : {}), set: { LR_extensionCase: extension } });
  if (s.get("renamingTokensOn") !== true) return;
  const [tokens, custom, first] = [s.get("tokens"), s.get("tokenCustomString") ?? "", s.get("initialSequenceNumber")];
  const text = `file naming template "${shown(s, "tokens")}"`;
  if (!safeNameText(tokens) || tokens === "" || !safeNameText(custom)) {
    m.other.push(`${text} (not passed on: it or its custom text is missing, or could name a folder)`);
    return;
  }
  // The SDK Guide's naming tokens {{com.adobe.GPS}} and {{com.adobe.GPSAltitude}}; what Lightroom writes for them is [unverified].
  const place = /\{\{com\.adobe\.GPS/i.test(tokens);
  const told = place ? `${text} (puts the GPS position in the file names: passed on only with remove_location: false)` : text;
  m.carried.push({ text: told, set: { LR_renamingTokensOn: true, LR_tokens: tokens, LR_tokenCustomString: custom, LR_initialSequenceNumber: whole(first) ? first : 1 }, ...(place ? { by: "place" as const } : {}) });
}

function metadata(s: LuaTable, format: string, m: Mapped): void {
  const all = s.get("embeddedMetadataOption");
  const minimal = all === undefined && s.get("minimizeEmbeddedMetadata") === true;
  const limited = `metadata limited to ${shown(s, "embeddedMetadataOption")}`;
  if (format === "ORIGINAL") {
    if (all !== undefined && all !== "all") m.privacy.push(`${limited} (the original file keeps all of it)`);
    else if (minimal) m.privacy.push("minimal metadata (the original file keeps all of it)");
    if (s.get("removeLocationMetadata") === true) m.privacy.push("remove the location (the original file keeps it)");
  } else if (oneOf(all, ["copyrightOnly", "copyrightAndContactOnly", "allExceptCameraInfo"])) m.carried.push({ text: limited, set: { LR_embeddedMetadataOption: all } });
  else if (all !== undefined && all !== "all") m.privacy.push(`${limited} (not a value the SDK Guide lists: all of it is written)`);
  else if (minimal) m.carried.push({ text: "minimal metadata", set: { LR_minimizeEmbeddedMetadata: true } });
  // The SDK Guide documents no key for person info, so it is not sent.
  if (s.get("removeFaceMetadata") === true) m.privacy.push("remove person info");
  if (s.get("metadata_keywordOptions") === "lightroomHierarchical") {
    if (format === "ORIGINAL") m.other.push("keywords written as a hierarchy");
    else m.carried.push({ text: "keywords written as a hierarchy", set: { LR_metadata_keywordOptions: "lightroomHierarchical" } });
  }
}

/** What is never taken from a preset, and every setting not known here. */
function neverTaken(s: LuaTable, format: string, { other: out }: Mapped): void {
  const credentials = s.get("contentCredentials_include_status");
  if (credentials !== undefined && credentials !== "exclude") out.push("content credentials");
  if (s.get("includeVideoFiles") === true || s.get("export_videoFileHandling") === "include") out.push("include video files");
  if (s.get("reimportExportedPhoto") === true) out.push("add the exported files to the catalog");
  const after = s.get("export_postProcessing");
  if (after !== undefined && after !== "doNothing") out.push(`after the export: ${shown(s, "export_postProcessing")}`);
  const collision = s.get("collisionHandling");
  if (collision !== undefined && !["rename", "overwrite", "skip"].includes(String(collision))) out.push(collision === "ask" ? "ask what to do with a file already there (without on_existing the new file is renamed)" : `files already there: ${shown(s, "collisionHandling")}`);
  // A format's own settings start with its name ("DNG_embedRAW"); those of another format do nothing here, nor does one that is off.
  const ofAnother = (key: string): boolean => (/^(jpeg|png|tiff|dng|psd|jxl|avif)_/i.exec(key)?.[1]?.toUpperCase() ?? format) !== format;
  const others = [...s].filter(([, v]) => v !== false && v !== undefined).map(([k]) => String(k)).filter((k) => !QUIET.has(k) && !ofAnother(k));
  if (others.length > 0) out.push(`other settings: ${others.slice(0, 10).map((k) => clip(k, 60)).join(", ")}${others.length > 10 ? ` and ${others.length - 10} more` : ""}`);
}

/** The preset's settings for a file of `format` (Lightroom's name); `resized` is its resize as export-preset-args.ts read it. */
export function presetSettings(s: LuaTable, format: string, resized: string | object | null): Mapped {
  const m: Mapped = { carried: [], important: [], privacy: [], other: [] };
  if (format !== "ORIGINAL") {
    sizing(s, resized, m);
    picture(s, format, m);
  }
  naming(s, m);
  metadata(s, format, m);
  neverTaken(s, format, m);
  return m;
}
