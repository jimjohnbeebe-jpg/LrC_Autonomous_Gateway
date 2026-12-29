// lr_export_photos (GitHub issue #55, plugin 0.17.0 Transfer.lua): one plugin command per photo, in the loop and time
// budget lr_import_photos has (tools-files.ts); the disk side is library\files.ts. With `preset` (issue #351) the preset
// file is read here (library\export-presets.ts), and what the arguments cannot say goes in the payload's `settings`.
// `record` (issue #346) writes down which file came from which photo: export-record.ts.

import type { CommandPayloads } from "../bridge/index.js";
import {
  EXPORT_PHOTO_TIMEOUT_MS,
  FORMAT_NAMES,
  applyPreset,
  defaultExportDir,
  expandHome,
  exportPresetRoots,
  findExportPreset,
  isCheckedFormat,
  newRun,
  oldSidecars,
  PlaceError,
  placeExport,
  type AppliedPreset,
  type ColorSpace,
  type OldSidecar,
  type OnExisting,
  type Placed,
  type RecordRun,
  writtenFormat,
} from "../library/index.js";
import { settingsHash } from "../params/index.js";
import { ToolError, featureUnavailable, toToolError } from "./errors.js";
import { recordExport, type Exported, type Outcome } from "./export-record.js";
import { TRANSFER_PLUGIN } from "./tools-collections.js";
import { eachInBudget, realBudget, type Budget } from "./tools-files.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type ExportFormat = CommandPayloads["export_photo"]["format"];
export type ExportPhotosArgs = {
  uuids: string[];
  /** Optional only with a preset that gives it (defs-files.ts). */
  folder?: string | undefined;
  format?: ExportFormat | undefined;
  preset?: string | undefined;
  start_number?: number | undefined;
  done_before?: number | undefined;
  quality?: number | undefined;
  lossless?: boolean | undefined;
  bit_depth?: 8 | 16 | undefined;
  color_space?: ColorSpace | undefined;
  long_edge?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  on_existing?: OnExisting | undefined;
  remove_location?: boolean | undefined;
  record?: boolean | undefined;
};

/** What the plugin gets: only the arguments that apply to the format; long_edge wins over width and height (defs-files.ts). */
export function exportPayload(a: ExportPhotosArgs & { format: ExportFormat }): Omit<CommandPayloads["export_photo"], "photo_uuid"> {
  const resize = a.long_edge !== undefined ? { long_edge: a.long_edge } : a.width !== undefined && a.height !== undefined ? { width: a.width, height: a.height } : {};
  return {
    format: a.format,
    ...((a.format === "jpeg" || a.format === "avif" || (a.format === "jxl" && a.lossless !== true)) && a.quality !== undefined ? { quality: a.quality } : {}),
    ...(a.format === "jxl" && a.lossless !== undefined ? { lossless: a.lossless } : {}),
    ...((a.format === "png" || a.format === "tiff" || a.format === "jxl") && a.bit_depth !== undefined ? { bit_depth: a.bit_depth } : {}),
    ...(a.format === "original" ? {} : resize),
    ...(a.remove_location !== undefined ? { remove_location: a.remove_location } : {}),
  };
}


/** The preset the call names, applied under its arguments; null without one. */
async function presetOf(ctx: ToolContext, args: ExportPhotosArgs): Promise<(AppliedPreset & { row: { name: string; folder: string; scope: string } }) | null> {
  if (args.preset === undefined || args.preset.trim() === "") return null;
  const roots = ctx.deps.exportPresetRoots ?? exportPresetRoots(ctx.deps.client.hello()?.catalog_path);
  const { preset, value } = await findExportPreset(roots, args.preset.trim());
  return { ...applyPreset(value, preset, args), row: { name: preset.name, folder: preset.folder, scope: preset.scope } };
}

/** The arguments the export runs with: the preset's under the given ones, or the given ones. */
function effective(args: ExportPhotosArgs, preset: AppliedPreset | null): ExportPhotosArgs & { format: ExportFormat; folder: string } {
  if (preset) {
    const { format } = preset.args;
    // defs-files.ts refuses it for a format that is given.
    if (args.lossless === true && (format === "jpeg" || format === "avif")) throw new ToolError("BAD_ARGUMENTS", `lossless is for format jxl, and the preset's format is ${format}. Nothing was exported.`, false);
    return { ...preset.args, uuids: args.uuids };
  }
  const { format, folder } = args;
  if (format === undefined || folder === undefined) throw new ToolError("BAD_ARGUMENTS", "Give format and folder, or a preset that has them.", false);
  return { ...args, format, folder };
}

/** How to go on with the photos left: done_before keeps numbered names counting, and marks the next call as the same run. */
function goOn(left: readonly string[], done: number) {
  return { not_yet: left, next: `Time is up for this call: call again with uuids = not_yet (${left.length} photos), done_before = ${done} and the same other arguments.` };
}

// The runs that ran out of time, each with the photos it left and the paths it wrote (and its record's run), so that the call that goes on with
// those photos neither overwrites nor skips over them, whatever was exported in between (Greptile, PR 387).
// ponytail: the last 20, in memory; after an engine restart a continued call treats them as any file already there.
type Paused = { folder: string; left: ReadonlySet<string>; written: Set<string>; record: RecordRun | null };
let paused: Paused[] = [];
function pausedRun(folder: string, doneBefore: number, uuids: readonly string[]): Paused | undefined {
  if (doneBefore === 0) return undefined;
  return paused.findLast((r) => r.folder === folder && uuids.every((u) => r.left.has(u)));
}

/**
 * The record's run: the next part of the paused one, a new one when a record is asked for, or none. The part is taken here,
 * so that a call that then stops at an unanswered photo has used it up: the next one goes on from there (Greptile, PR #430).
 */
function recordRun(before: Paused | undefined, asked: boolean | undefined): RecordRun | null {
  if (asked === false) return null;
  if (before?.record) return (before.record = { ...before.record, part: before.record.part + 1 });
  return asked ? newRun() : null;
}

/** The plugin's export of one photo; a JPEG XL or AVIF (issue #282) is checked to be one before it goes anywhere. */
async function rendered(ctx: ToolContext, uuid: string, payload: ReturnType<typeof exportPayload>, settings: Record<string, string | number | boolean> | undefined) {
  const { client } = ctx.deps;
  const { format } = payload;
  const asked = client.request("export_photo", { photo_uuid: uuid, ...payload, ...(settings ? { settings } : {}) }, { timeoutMs: EXPORT_PHOTO_TIMEOUT_MS });
  if (!isCheckedFormat(format)) return asked;
  const name = FORMAT_NAMES[format];
  const r = await asked.catch((err: unknown) => {
    const e = toToolError(err);
    // Transfer.lua's words for a format it does not know.
    if (e.code === "BAD_REQUEST" && e.message.startsWith("format must be")) {
      throw new ToolError("PLUGIN_TOO_OLD", `Lightroom runs an LrC-AVG plugin that does not know ${name}: nothing was exported. Restart Lightroom so it loads the current plugin.`, false);
    }
    throw err;
  });
  const formats = await Promise.all(r.files.map(writtenFormat));
  if (formats.length > 0 && formats.every((f) => f === format)) return r;
  throw featureUnavailable(`${name} export`, client.hello(), `Lightroom did not write a ${name} file. Nothing was put in the folder. Use another format, or the user updates Lightroom.`);
}

/** What is wrong for one photo of these is wrong for all: the rest are not sent. */
const FOR_ALL = new Set(["FEATURE_UNAVAILABLE", "PLUGIN_TOO_OLD"]);

/** One photo: exported into the plugin's folder, then placed. */
async function exportOne(ctx: ToolContext, uuid: string, payload: ReturnType<typeof exportPayload>, settings: Record<string, string | number | boolean> | undefined, folder: string, onExisting: OnExisting, written: Set<string>): Promise<Exported & { old_sidecars?: OldSidecar[] }> {
  const r = await rendered(ctx, uuid, payload, settings);
  if (payload.remove_location && r.remove_location !== true) {
    throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not know remove_location, so the file may hold the photo's position: it was not put in the folder. Restart Lightroom so it loads the current plugin.", false);
  }
  if (settings && r.settings === undefined) {
    throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not take a color space or a preset's settings, so the file is not what was asked for: it was not put in the folder. Restart Lightroom so it loads the current plugin.", false);
  }
  // This photo's own files are never older ones; after a failure `written` does not have them yet (Greptile, PR #448).
  const setAside = async (placed: readonly Placed[]) => (payload.format === "original" && onExisting === "overwrite" ? oldSidecars(placed, new Set([...written, ...placed.map((p) => p.file.toLowerCase())])) : []);
  try {
    const files = await placeExport(ctx.deps.exportDir ?? defaultExportDir(), r.dir, r.files, folder, onExisting, written);
    const old = await setAside(files);
    return { uuid, filename: r.filename ?? null, ...(r.copy_name ? { copy_name: r.copy_name } : {}), files, ...(old.length > 0 ? { old_sidecars: old } : {}) };
  } catch (err) {
    const keptIn = `What was not placed is kept in ${r.dir} until the engine next starts.`;
    // A raw that was replaced before the failure must not keep the older .acr either (Greptile, PR #445).
    const old = err instanceof PlaceError ? (await setAside(err.placed)).flatMap((o) => ("renamed_to" in o ? [` The older ${o.file} was renamed to ${o.renamed_to}.`] : [])) : [];
    throw new ToolError("MOVE_FAILED", `Lightroom exported ${r.filename ?? uuid}, but moving it into ${folder} failed: ${(err as Error).message} ${keptIn}${old.join("")}`, false, err instanceof PlaceError ? { placed: err.placed } : undefined);
  }
}

/** Which settings the file is made with, for the record; read before the export, so that an edit during it counts as later (Greptile, PR #462). */
async function hashInto(ctx: ToolContext, uuid: string, hashes: Map<string, string>): Promise<void> {
  // Not worth failing an export for: the record then has none.
  const r = await ctx.deps.client.request("get_settings", { photo_uuid: uuid }, { timeoutMs: 5000 }).catch(() => null);
  if (r) hashes.set(uuid, settingsHash(r.settings));
}

type Stopped = { done?: readonly Exported[]; failed?: Outcome["failed"]; maybe_done?: string };

/** A call that stopped at a photo Lightroom did not answer for (eachInBudget): its record too, named in the error's details. */
async function stopped(err: unknown, record: (o: Outcome) => Promise<object>): Promise<unknown> {
  if (!(err instanceof ToolError)) return err;
  const d = (err.details ?? {}) as Stopped;
  const o: Outcome = { exported: d.done ?? [], failed: d.failed ?? [], unanswered: d.maybe_done };
  return new ToolError(err.code, err.message, err.recoverable, { ...d, ...(await record(o)) });
}

export async function exportPhotos(ctx: ToolContext, args: ExportPhotosArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  return run(ctx, "lr_export_photos", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_export_photos", TRANSFER_PLUGIN, "it exports to a folder of your choice");
    const preset = await presetOf(ctx, args);
    const used = effective(args, preset);
    const folder = expandHome(used.folder);
    const payload = exportPayload(used);
    const color = args.color_space !== undefined && payload.format !== "original" ? { LR_export_colorSpace: args.color_space } : undefined;
    const before = args.done_before ?? 0;
    return sessions.whenIdle("lr_export_photos", async () => {
      const earlier = pausedRun(folder, before, args.uuids);
      const written = earlier?.written ?? new Set<string>();
      const recorded = recordRun(earlier, args.record);
      const hashes = new Map<string, string>();
      const partly = new Map<string, Placed[]>();
      const catalog = ctx.deps.client.hello()?.catalog_path ?? null;
      const record = async (o: Outcome) => (recorded ? recordExport(ctx, { run: recorded, catalog, folder, format: payload.format, preset: preset?.row.name ?? null }, args.uuids, { ...o, partly, hashes }) : {});
      const exported: Exported[] = [];
      let refused: ToolError | null = null;
      const { failed, left } = await eachInBudget(args.uuids, budget, () => exported, async (uuid, i) => {
        if (refused) throw refused;
        if (recorded) await hashInto(ctx, uuid, hashes);
        try {
          exported.push(await exportOne(ctx, uuid, payload, preset ? preset.settingsFor(i, args.uuids.length) : color, folder, used.on_existing ?? "rename", written));
        } catch (err) {
          const { placed } = ((err instanceof ToolError ? err.details : undefined) ?? {}) as { placed?: Placed[] };
          if (placed) partly.set(uuid, placed);
          if (err instanceof ToolError && FOR_ALL.has(err.code)) refused = err;
          throw err;
        }
      }).catch(async (err: unknown) => Promise.reject(await stopped(err, record)));
      if (left.length > 0) paused = [...paused, { folder, left: new Set(left), written, record: recorded }].slice(-20);
      const json = {
        folder,
        ...(preset ? { preset: preset.row, applied: preset.applied, overridden: preset.overridden, not_applied: preset.not_applied } : {}),
        ...(payload.remove_location ? { location_removed: true } : {}),
        exported,
        failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
        ...(await record({ exported, failed })),
        ...(left.length > 0 ? goOn(left, before + args.uuids.length - left.length) : {}),
      };
      return { json, log: { exported: exported.length, failed: failed.length, not_yet: left.length } };
    });
  });
}
