// lr_audit_exports (GitHub issue #401, last part): the exported files of a shoot, each held against the others of its scene,
// with the odd ones on a sheet beside a typical one and the settings that would bring each back. The scenes are those of
// lr_segment_scenes; which file belongs to which photo comes from the export records (issue #346). export-odd.ts decides; here
// the files are read, a few at a time, until the call budget is used up (audit_id goes on). Nothing is written: the settings
// go through lr_set_develop_settings' dry run, where the user agrees to them.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { CALL_BUDGET_MS, newestExports, type ExportedFile, type FoundExports } from "../library/index.js";
import { deliveredThumb, measureDelivered, type Delivered } from "../metrics/index.js";
import { settingsHash } from "../params/index.js";
import { contactSheet, type Panel } from "../preview/index.js";
import { UNANSWERED } from "../sync/target.js";
import { callCancelled } from "./call-context.js";
import { ToolError, toToolError } from "./errors.js";
import { defaultRecordDir } from "./export-record.js";
import { BADGES, MIN_IN_SCENE, correction, oddFiles, type Badge, type Measured, type OddFile } from "./export-odd.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import type { Frame, Scene } from "./scenes.js";
import type { Budget } from "./tools-files.js";
import { KEEP_MS, keptScenes } from "./tools-scenes.js";
import { PREVIEW_QUALITY, ms, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

/** Odd files on one sheet, each with its scene's typical file beside it: 5 rows of two pairs. */
export const PER_PAGE = 10;
const COLS = 4;
const THUMB_EDGE = 500;
/** Files read at the same time; sharp uses several threads for each [inference: the figure]. */
const AT_ONCE = 4;
/** Names given for files that are gone or do not open. */
const NAMED = 10;

export type ExportCheckArgs = { scene_id?: string | undefined; folder?: string | undefined; audit_id?: string | undefined; page?: number | undefined };
type Read = ExportedFile & { frame: Frame; m: Delivered | null; why?: "missing" | "unreadable"; changed: boolean };
type Kept = { id: string; until: number; catalog: string | undefined; scenes: Scene[]; found: FoundExports; files: Read[]; read: number; read_ms: number; odd: OddFile[] | null };

const kept = new WeakMap<ToolContext, Kept>();
const gone = (why: string): ToolError => new ToolError("AUDIT_EXPIRED", `${why} Start again: call lr_audit_exports with the scene_id.`, true);

async function keptFor(ctx: ToolContext, args: ExportCheckArgs, now: number): Promise<Kept> {
  const open = ctx.deps.client.hello()?.catalog_path;
  if (args.audit_id !== undefined) {
    const k = kept.get(ctx);
    if (!k || k.id !== args.audit_id || k.until <= now) throw gone("This check is no longer kept.");
    if (k.catalog !== undefined && open !== undefined && open !== k.catalog) throw gone("Another catalog is open in Lightroom now.");
    k.until = now + KEEP_MS;
    return k;
  }
  const scenes = keptScenes(ctx, args.scene_id as string);
  const frames = scenes.flatMap((s) => s.frames);
  const found = await newestExports(ctx.deps.exportRecordDir ?? defaultRecordDir(), new Set(frames.map((f) => f.uuid)), open, args.folder);
  const files = frames.flatMap((frame): Read[] => {
    const file = found.files.get(frame.uuid);
    return file ? [{ ...file, frame, m: null, changed: false }] : [];
  });
  if (files.length === 0) {
    const where = args.folder === undefined ? "" : ` in ${args.folder}`;
    throw new ToolError("NO_EXPORTS", `No export record names a file of these ${frames.length} photos${where} that can be checked (${found.records} records read). Only exports made with lr_export_photos and record: true can be checked, as JPEG, TIFF, PNG or AVIF.`, false);
  }
  const k: Kept = { id: randomUUID(), until: now + KEEP_MS, catalog: open, scenes, found, files, read: 0, read_ms: 0, odd: null };
  kept.set(ctx, k);
  return k;
}

async function measure(f: Read): Promise<void> {
  const size = await fs.stat(f.path).then((s) => s.size, () => null);
  if (size === null) return void (f.why = "missing");
  f.changed = f.bytes !== null && size !== f.bytes;
  try {
    f.m = await measureDelivered(f.path);
  } catch {
    f.why = "unreadable";
  }
}

const round = (n: number): number => Math.round(n * 10) / 10;
const shownMeasure = (m: { L: number; blown: number; crushed: number; white: Delivered["white"] }): Record<string, unknown> => ({
  lightness: round(m.L), blown_pct: round(m.blown), crushed_pct: round(m.crushed), ...(m.white ? { warm_mired: round(m.white.warm[2] as number), green_tint: round(m.white.green[2] as number) } : {}),
});

/** The settings that would bring a file's photo back, or why none are given. */
async function fixOf(ctx: ToolContext, o: OddFile, file: Read): Promise<Record<string, unknown>> {
  if (file.changed) return { no_fix: "The file is no longer the one that was exported, so its measurements may not be Lightroom's doing." };
  const { client, map } = ctx.deps;
  try {
    const uuid = o.frame.uuid;
    const raw = (await client.request("get_settings", { photo_uuid: uuid })).settings;
    if (file.settings_hash === undefined) return { no_fix: "The export record does not say which settings this file was made with: export the photo again, then check again." };
    if (settingsHash(raw) !== file.settings_hash) return { no_fix: "The photo's settings are no longer those of this export: export it again, then check again." };
    const now = map.fromSdk(raw);
    const { settings, not } = correction(o, now.settings, now.pipeline === "raw");
    const sdk = map.toSdk(settings, { processVersion: now.process_version, pipeline: now.pipeline, hdr: now.hdr });
    // Without the white balance mode, a text: lr_set_develop_settings sets it with the temperature.
    const write = Object.fromEntries(Object.entries(sdk).filter(([, v]) => typeof v === "number"));
    return { ...(Object.keys(write).length > 0 ? { settings: write } : {}), ...(not.length > 0 ? { by_hand: not } : {}) };
  } catch (err) {
    const e = toToolError(err);
    if (UNANSWERED.has(e.code)) throw e;
    return { no_fix: e.message };
  }
}

async function sheetOf(odd: readonly OddFile[], from: number, paths: ReadonlyMap<string, Read>): Promise<Awaited<ReturnType<typeof contactSheet>> | null> {
  const cell = async (x: Measured, label: string): Promise<Panel | null> => {
    const file = paths.get(x.frame.uuid);
    const image = file ? await deliveredThumb(file.path, THUMB_EDGE, 85).catch(() => null) : null; // moved since it was measured
    return image ? { image, label } : null;
  };
  const cells = await Promise.all(odd.flatMap((o, i) => [cell(o, `${from + i + 1} ${o.badges.join(" ")}`), cell(o.like, `SCENE ${o.scene}`)]));
  return cells.some((c) => c) ? contactSheet(cells, { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY, cols: COLS }) : null;
}

export function auditExports(ctx: ToolContext, args: ExportCheckArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_audit_exports", args, async () => {
    await ctx.deps.ensureBridge();
    const work = async (): Promise<ToolOutput> => {
      const start = budget.now();
      const k = await keptFor(ctx, args, start);
      const t0 = performance.now();
      // At least one round a call, however slow, so that calling again always gets further.
      while (k.read < k.files.length && !callCancelled()) {
        const some = k.files.slice(k.read, k.read + AT_ONCE);
        await Promise.all(some.map(measure));
        k.read += some.length;
        if (budget.now() - start > budget.ms) break;
      }
      k.read_ms += ms(t0);
      if (k.read < k.files.length) {
        const next = `Not finished: ${k.read} of ${k.files.length} files read. Call again with audit_id "${k.id}" until \`complete\` is true.`;
        return { json: { ok: true, audit_id: k.id, complete: false, files: k.files.length, read: k.read, next }, log: { complete: false, read: k.read, read_ms: k.read_ms } };
      }
      return finished(ctx, k, args.page ?? 1);
    };
    return ctx.sessions ? ctx.sessions.whenIdle("lr_audit_exports", work) : work();
  });
}

/** Counts of what was not checked, and the names of files that are gone or do not open. */
function leftOut(k: Kept, small: number): Record<string, unknown> {
  const all = k.scenes.reduce((sum, s) => sum + s.frames.length, 0);
  const { replaced, other_format } = k.found;
  const count = {
    not_exported: all - k.files.length - replaced.size - other_format.size,
    replaced: replaced.size,
    other_format: other_format.size,
    missing: k.files.filter((f) => f.why === "missing").length,
    unreadable: k.files.filter((f) => f.why === "unreadable").length,
    scene_too_small: small,
  };
  const some = Object.fromEntries(Object.entries(count).filter(([, n]) => n > 0));
  const bad = k.files.filter((f) => f.why);
  return {
    ...(Object.keys(some).length > 0 ? { not_checked: some } : {}),
    ...(bad.length > 0 ? { files_not_read: bad.slice(0, NAMED).map((f) => f.path) } : {}),
    ...(k.found.unreadable > 0 ? { records_not_read: k.found.unreadable } : {}),
  };
}

async function finished(ctx: ToolContext, k: Kept, page: number): Promise<ToolOutput> {
  const by = new Map(k.files.map((f) => [f.frame.uuid, f]));
  const measured = k.scenes.map((s) => s.frames.flatMap((frame): Measured[] => {
    const m = by.get(frame.uuid)?.m;
    return m ? [{ frame, m }] : [];
  }));
  const small = measured.filter((s) => s.length < MIN_IN_SCENE).reduce((sum, s) => sum + s.length, 0);
  const odd = (k.odd ??= k.scenes.flatMap((s, i) => oddFiles(s, i + 1, measured[i] as Measured[])).sort((x, y) => y.by - x.by));
  const pages = Math.max(1, Math.ceil(odd.length / PER_PAGE));
  if (page > pages) throw new ToolError("INVALID_ARGUMENTS", `There is no page ${page}: there are ${pages}.`, false);
  const checked = measured.reduce((sum, s) => sum + s.length, 0) - small;
  const badges = Object.fromEntries(BADGES.map((b: Badge) => [b, odd.filter((o) => o.badges.includes(b)).length]).filter(([, n]) => (n as number) > 0));
  const head = { ok: true, audit_id: k.id, complete: true, files: k.files.length, checked, odd: odd.length, ...(odd.length > 0 ? { badges } : {}), ...leftOut(k, small) };
  const log = { complete: true, files: k.files.length, checked, odd: odd.length, badges, read_ms: k.read_ms };
  if (odd.length === 0) return { json: { ...head, timing: { read_ms: Math.round(k.read_ms) } }, log };

  const from = (page - 1) * PER_PAGE;
  const some = odd.slice(from, from + PER_PAGE);
  const list: Array<Record<string, unknown>> = [];
  for (const [i, o] of some.entries()) {
    const file = by.get(o.frame.uuid) as Read;
    list.push({
      n: from + i + 1, uuid: o.frame.uuid, filename: o.frame.filename, ...(o.frame.copy_name ? { copy_name: o.frame.copy_name } : {}), file: file.path, scene: o.scene, badges: o.badges,
      measured: shownMeasure(o.m), scene_has: shownMeasure(o.middle), ...(await fixOf(ctx, o, file)),
    });
  }
  const sheet = await sheetOf(some, from, by);
  const fixable = list.some((r) => r["settings"] !== undefined);
  const json = {
    ...head, page, pages, list,
    ...(sheet ? { sheet: { width: sheet.width, height: sheet.height, rows: sheet.rows, cols: sheet.cols } } : {}),
    ...(fixable ? { next: "Show the user the sheet and ask which of them to correct: some are meant to look different. For those, call lr_set_develop_settings with dry_run: true and `items` (each one's uuid and settings), show the changes, and write them once the user agrees. They are estimates: export those photos again and check again." } : {}),
    timing: { read_ms: Math.round(k.read_ms) },
  };
  return { json, ...(sheet ? { image: sheet.jpeg } : {}), log };
}
