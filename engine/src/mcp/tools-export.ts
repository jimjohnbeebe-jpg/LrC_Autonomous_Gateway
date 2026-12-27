// lr_export_photos (GitHub issue #55, plugin 0.17.0 Transfer.lua): one plugin command per photo, in the loop and time
// budget lr_import_photos has (tools-files.ts); the disk side is library\files.ts. With `preset` (issue #351) the preset
// file is read here (library\export-presets.ts), and what the arguments cannot say goes in the payload's `settings`.

import type { CommandPayloads } from "../bridge/index.js";
import {
  EXPORT_PHOTO_TIMEOUT_MS,
  applyPreset,
  defaultExportDir,
  expandHome,
  exportPresetRoots,
  findExportPreset,
  placeExport,
  type AppliedPreset,
  type OnExisting,
  type Placed,
} from "../library/index.js";
import { ToolError } from "./errors.js";
import { TRANSFER_PLUGIN } from "./tools-collections.js";
import { eachInBudget, realBudget, type Budget } from "./tools-files.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type ExportFormat = "jpeg" | "png" | "tiff" | "original";
export type ExportPhotosArgs = {
  uuids: string[];
  /** Optional only with a preset that gives it (defs-files.ts). */
  folder?: string | undefined;
  format?: ExportFormat | undefined;
  preset?: string | undefined;
  start_number?: number | undefined;
  done_before?: number | undefined;
  quality?: number | undefined;
  bit_depth?: 8 | 16 | undefined;
  long_edge?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  on_existing?: OnExisting | undefined;
  remove_location?: boolean | undefined;
};

/** What the plugin gets: only the arguments that apply to the format; long_edge wins over width and height (defs-files.ts). */
export function exportPayload(a: ExportPhotosArgs & { format: ExportFormat }): Omit<CommandPayloads["export_photo"], "photo_uuid"> {
  const resize = a.long_edge !== undefined ? { long_edge: a.long_edge } : a.width !== undefined && a.height !== undefined ? { width: a.width, height: a.height } : {};
  return {
    format: a.format,
    ...(a.format === "jpeg" && a.quality !== undefined ? { quality: a.quality } : {}),
    ...((a.format === "png" || a.format === "tiff") && a.bit_depth !== undefined ? { bit_depth: a.bit_depth } : {}),
    ...(a.format === "original" ? {} : resize),
    ...(a.remove_location !== undefined ? { remove_location: a.remove_location } : {}),
  };
}

const NOT_TRIED = "The preset's settings were passed to Lightroom. That the files match Lightroom's own export with this preset is not yet confirmed.";

/** The preset the call names, applied under its arguments; null without one. */
async function presetOf(ctx: ToolContext, args: ExportPhotosArgs): Promise<(AppliedPreset & { row: { name: string; folder: string; scope: string } }) | null> {
  if (args.preset === undefined || args.preset.trim() === "") return null;
  const roots = ctx.deps.exportPresetRoots ?? exportPresetRoots(ctx.deps.client.hello()?.catalog_path);
  const { preset, value } = await findExportPreset(roots, args.preset.trim());
  return { ...applyPreset(value, preset, args), row: { name: preset.name, folder: preset.folder, scope: preset.scope } };
}

/** The arguments the export runs with: the preset's under the given ones, or the given ones. */
function effective(args: ExportPhotosArgs, preset: AppliedPreset | null): ExportPhotosArgs & { format: ExportFormat; folder: string } {
  if (preset) return { ...preset.args, uuids: args.uuids };
  const { format, folder } = args;
  if (format === undefined || folder === undefined) throw new ToolError("BAD_ARGUMENTS", "Give format and folder, or a preset that has them.", false);
  return { ...args, format, folder };
}

/** How to go on with the photos left: done_before keeps numbered names counting, and marks the next call as the same run. */
function goOn(left: readonly string[], done: number) {
  return { not_yet: left, next: `Time is up for this call: call again with uuids = not_yet (${left.length} photos), done_before = ${done} and the same other arguments.` };
}

// The runs that ran out of time, each with the photos it left and the paths it wrote, so that the call that goes on with
// those photos neither overwrites nor skips over them, whatever was exported in between (Greptile, PR 387).
// ponytail: the last 20, in memory; after an engine restart a continued call treats them as any file already there.
let paused: Array<{ folder: string; left: ReadonlySet<string>; written: Set<string> }> = [];
function writtenBy(folder: string, doneBefore: number, uuids: readonly string[]): Set<string> {
  if (doneBefore === 0) return new Set();
  return paused.findLast((r) => r.folder === folder && uuids.every((u) => r.left.has(u)))?.written ?? new Set();
}

/** One photo: exported into the plugin's folder, then placed. */
async function exportOne(ctx: ToolContext, uuid: string, payload: ReturnType<typeof exportPayload>, settings: Record<string, string | number | boolean> | undefined, folder: string, onExisting: OnExisting, written: Set<string>) {
  const r = await ctx.deps.client.request("export_photo", { photo_uuid: uuid, ...payload, ...(settings ? { settings } : {}) }, { timeoutMs: EXPORT_PHOTO_TIMEOUT_MS });
  if (payload.remove_location && r.remove_location !== true) {
    throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not know remove_location, so the file may hold the photo's position: it was not put in the folder. Restart Lightroom so it loads the current plugin.", false);
  }
  if (settings && r.settings === undefined) {
    throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not take a preset's settings, so the file is not what the preset asks for: it was not put in the folder. Restart Lightroom so it loads the current plugin.", false);
  }
  try {
    return { uuid, filename: r.filename ?? null, files: await placeExport(ctx.deps.exportDir ?? defaultExportDir(), r.dir, r.files, folder, onExisting, written) };
  } catch (err) {
    const keptIn = `What was not placed is kept in ${r.dir} until the engine next starts.`;
    throw new ToolError("MOVE_FAILED", `Lightroom exported ${r.filename ?? uuid}, but moving it into ${folder} failed: ${(err as Error).message} ${keptIn}`, false);
  }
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
    const before = args.done_before ?? 0;
    return sessions.whenIdle("lr_export_photos", async () => {
      const written = writtenBy(folder, before, args.uuids);
      const exported: Array<{ uuid: string; filename: string | null; files: Placed[] }> = [];
      const { failed, left } = await eachInBudget(args.uuids, budget, () => exported, async (uuid, i) => {
        exported.push(await exportOne(ctx, uuid, payload, preset?.settingsFor(i, args.uuids.length), folder, used.on_existing ?? "rename", written));
      });
      if (left.length > 0) paused = [...paused, { folder, left: new Set(left), written }].slice(-20);
      const json = {
        folder,
        ...(preset ? { preset: preset.row, applied: preset.applied, overridden: preset.overridden, not_applied: preset.not_applied, note: NOT_TRIED } : {}),
        ...(payload.remove_location ? { location_removed: true } : {}),
        exported,
        failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
        ...(left.length > 0 ? goOn(left, before + args.uuids.length - left.length) : {}),
      };
      return { json, log: { exported: exported.length, failed: failed.length, not_yet: left.length } };
    });
  });
}
