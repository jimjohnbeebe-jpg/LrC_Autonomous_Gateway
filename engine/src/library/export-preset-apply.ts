// lr_export_photos' `preset` (GitHub issue #351): the arguments given win over the preset, which wins over the defaults.
// Never taken from a preset: what happens to a file already there, and keeping the GPS position (only the argument
// remove_location: false does that). Lightroom's own destination, export service, re-import and post-processing are not
// settings the plugin takes (export-preset-settings.ts); the preset's folder is where the engine puts the files.
//
// Each photo is exported in an LrExportSession of its own (plugin Transfer.lua), so Lightroom cannot count across them:
// the sequence number's start is raised by the photo's place in the run (`done_before` photos of earlier calls, then
// this call's), and the "image #" and "total #" tokens are written into the template as numbers. Lightroom 16.1 wrote
// both as asked [handle: docs\reports\phase11\EXPORT-PRESETS-351.md "Numbers"].

import path from "node:path";
import { ToolError } from "../mcp/errors.js";
import { pictureArgs, resize, type ExportPresetArgs, type Usable } from "./export-preset-args.js";
import { clip, presetSettings, type Carried, type Settings } from "./export-preset-settings.js";
import type { ColorSpace } from "./icc.js";
import type { LuaTable } from "./lrtemplate.js";

type Format = ExportPresetArgs["format"];
export type GivenArgs = { [K in keyof ExportPresetArgs]?: ExportPresetArgs[K] | undefined } & { start_number?: number | undefined; done_before?: number | undefined; color_space?: ColorSpace | undefined };
export type AppliedPreset = {
  args: ExportPresetArgs & { folder: string };
  applied: string[];
  overridden: string[];
  not_applied: string[];
  /** The payload's `settings` for the photo at `index` of `total`; undefined when the preset adds none. */
  settingsFor: (index: number, total: number) => Settings | undefined;
};

const LR_FORMAT: Record<Format, string> = { jpeg: "JPEG", png: "PNG", tiff: "TIFF", jxl: "JXL", avif: "AVIF", original: "ORIGINAL" };
const SIZE_KEYS = ["long_edge", "width", "height"] as const;
const COUNTED = /\{\{naming_(operationSequence|sequenceTotal)_(\d)Digits?\}\}/g;

/** The arguments the export runs with: the given ones, else the preset's. */
function merged(s: LuaTable, preset: ExportPresetArgs, given: GivenArgs): ExportPresetArgs & { folder: string } {
  const format = given.format ?? preset.format;
  const folder = given.folder ?? preset.folder;
  if (folder === undefined) throw new ToolError("BAD_ARGUMENTS", "The preset names no folder to use: ask the user for one and give it as folder.", false);
  if (format === "original" && given.remove_location === true) throw new ToolError("BAD_ARGUMENTS", "remove_location is not for format original, which is the photo's own file", false);
  const sized = given.long_edge !== undefined || (given.width !== undefined && given.height !== undefined);
  const size = sized ? given : preset;
  const image = format !== "original";
  const out: GivenArgs = {
    format,
    folder,
    quality: given.quality ?? preset.quality,
    // A quality given asks for a file that is not lossless.
    lossless: given.lossless ?? (given.quality === undefined ? preset.lossless : undefined),
    bit_depth: given.bit_depth ?? preset.bit_depth,
    ...(image ? { long_edge: size.long_edge, width: size.width, height: size.height } : {}),
    on_existing: given.on_existing,
    remove_location: given.remove_location ?? (image && s.get("removeLocationMetadata") === true ? true : undefined),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as ExportPresetArgs & { folder: string };
}

/** The arguments that replaced something the preset says. */
function overrides(s: LuaTable, preset: ExportPresetArgs, given: GivenArgs, dropped: readonly Carried[]): string[] {
  const beat = (key: keyof ExportPresetArgs, theirs: unknown = preset[key]): boolean => given[key] !== undefined && theirs !== undefined && given[key] !== theirs;
  const resized = s.get("size_doConstrain") === true;
  return [
    ...(beat("format") ? ["format"] : []),
    ...(given.folder !== undefined && preset.folder !== undefined && path.resolve(given.folder) !== path.resolve(preset.folder) ? ["folder"] : []),
    ...(beat("quality") || dropped.some((c) => c.by === "quality") ? ["quality"] : []),
    ...(beat("lossless") || (preset.lossless === true && given.lossless === undefined && given.quality !== undefined) ? ["lossless"] : []),
    ...(beat("bit_depth") ? ["bit_depth"] : []),
    ...SIZE_KEYS.filter((k) => resized && given[k] !== undefined && given[k] !== preset[k]),
    ...(beat("on_existing", s.get("collisionHandling")) ? ["on_existing"] : []),
    ...(beat("remove_location", s.get("removeLocationMetadata")) ? ["remove_location"] : []),
    ...(given.color_space !== undefined && (given.format ?? preset.format) !== "original" && s.get("export_colorSpace") !== undefined && s.get("export_colorSpace") !== given.color_space ? ["color_space"] : []),
    ...(given.start_number !== undefined && s.get("renamingTokensOn") === true ? ["start_number"] : []),
  ];
}

/** What the preset gave of the arguments, in words. */
function fromArgs(args: ExportPresetArgs, given: GivenArgs): string[] {
  const own = (key: keyof ExportPresetArgs, text: string): string[] => (given[key] === undefined && args[key] !== undefined ? [text] : []);
  return [
    ...own("format", `format ${args.format}`),
    ...own("folder", `folder ${clip(args.folder ?? "", 300)}`),
    ...(args.format === "jpeg" || args.format === "jxl" || args.format === "avif" ? own("quality", `quality ${args.quality}`) : []),
    ...(args.lossless === true ? own("lossless", "lossless") : []),
    ...(args.format === "png" || args.format === "tiff" || args.format === "jxl" ? own("bit_depth", `${args.bit_depth} bits per channel`) : []),
    ...own("long_edge", `long edge ${args.long_edge} pixels`),
    ...own("width", `fit within ${args.width} x ${args.height} pixels`),
    ...own("remove_location", "location left out"),
  ];
}

/** What the preset says that this export does not do, beyond export-preset-settings.ts' own lists. */
function declined(s: LuaTable, preset: ExportPresetArgs, args: ExportPresetArgs, given: GivenArgs): string[] {
  const out: string[] = [];
  if (args.format !== "original" && s.get("removeLocationMetadata") === false && given.remove_location === undefined) {
    out.push("keeps the location: it is still left out; only remove_location: false keeps it");
  }
  const collision = s.get("collisionHandling");
  if ((collision === "overwrite" || collision === "skip") && given.on_existing === undefined) {
    out.push(`files already there: ${collision} (not taken from a preset: the new file is renamed unless on_existing says otherwise)`);
  }
  if (args.format === "original" && preset.format !== "original") out.push("its picture settings (size, colour space, sharpening, watermark): an original file is copied as it is");
  if (preset.folder === undefined) out.push(`its destination (${clip(String(s.get("export_destinationType") ?? "none"))}): the files go to folder`);
  return out;
}

/** The settings of the photo at `index` of `total`, its numbers filled in. */
function numbered(base: Settings, first: number, index: number, total: number): Settings {
  const tokens = base.LR_tokens;
  if (typeof tokens !== "string") return base;
  return {
    ...base,
    LR_tokens: tokens.replace(COUNTED, (_, kind: string, digits: string) => String(kind === "sequenceTotal" ? total : index + 1).padStart(Number(digits), "0")),
    LR_initialSequenceNumber: first + index,
  };
}

/** `s` is the preset file's `value` table and `verdict` what export-preset-args.ts made of it. */
export function applyPreset(s: LuaTable, verdict: Usable, given: GivenArgs): AppliedPreset {
  // Quality, bit depth and size are read for the format that is written, which the argument may have changed.
  const { quality: _q, lossless: _n, bit_depth: _b, long_edge: _l, width: _w, height: _h, ...own } = verdict.export_args;
  const preset: ExportPresetArgs = { ...own, ...pictureArgs(s, given.format ?? own.format) };
  const args = merged(s, preset, given);
  const m = presetSettings(s, LR_FORMAT[args.format], s.get("size_doConstrain") === true ? resize(s) : null);
  const sized = given.long_edge !== undefined || (given.width !== undefined && given.height !== undefined);
  const replaced = (c: Carried): boolean => (c.by === "size" && sized) || (c.by === "quality" && given.quality !== undefined) || (c.by === "color" && given.color_space !== undefined);
  // A name that holds the position would give away what the file leaves out.
  const tellsPlace = (c: Carried): boolean => c.by === "place" && given.remove_location !== false;
  const carried = m.carried.filter((c) => !replaced(c) && !tellsPlace(c));
  const base: Settings = Object.assign({}, ...carried.map((c) => c.set), given.color_space !== undefined && args.format !== "original" ? { LR_export_colorSpace: given.color_space } : {});
  const first = given.start_number ?? (typeof base.LR_initialSequenceNumber === "number" ? base.LR_initialSequenceNumber : 1);
  const before = given.done_before ?? 0;
  return {
    args,
    applied: [...fromArgs(args, given), ...carried.flatMap((c) => (c.text !== undefined ? [c.text] : []))],
    overridden: overrides(s, preset, given, m.carried.filter(replaced)),
    not_applied: [...m.privacy, ...m.carried.filter(tellsPlace).map((c) => `privacy: ${c.text}`), ...m.important, ...m.other, ...declined(s, preset, args, given)],
    settingsFor: (index, total) => (Object.keys(base).length > 0 ? numbered(base, first, before + index, before + total) : undefined),
  };
}
