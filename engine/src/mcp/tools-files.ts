// lr_export_photos and lr_import_photos (GitHub issue #55, engine 0.17.0, plugin 0.17.0 Transfer.lua):
// Automaat's export_photos and import_photos, added back. One plugin command per photo, so each has
// its own time limit and the call can stop between photos; the disk side is library\files.ts. Both run
// between sessions, in the session queue, as lr_set_rating does (tools-catalog.ts): an import writes
// the catalog, and an export would compete with a session's previews for Lightroom's exporter
// [inference].
//
// A command with no answer stops the call, as lr_set_rating's loop does (library\write.ts): the error
// lists what was done, and the photo that may still be exported or imported (`maybe_done`).
// lr_import_photos' folder_template, name_template and dry_run: issue #139 gap 1 (library\capture-date.ts);
// stack_gap_seconds: issue #139, the groups in library\stack-groups.ts, the stack made by the plugin's addPhoto;
// separate_jpegs: issue #283, the RAW+JPEG pairs in library\raw-jpeg.ts.

import path from "node:path";
import type { CommandPayloads } from "../bridge/index.js";
import {
  CALL_BUDGET_MS,
  EXPORT_PHOTO_TIMEOUT_MS,
  IMPORT_PHOTO_TIMEOUT_MS,
  copyForImport,
  datesOnce,
  defaultExportDir,
  expandHome,
  importDestination,
  joinsPrevious,
  listForImport,
  placeExport,
  type CaptureDate,
  type DateOf,
  type ImportListing,
  type ImportTemplates,
  type OnExisting,
  type Placed,
} from "../library/index.js";
import { UNANSWERED, mayHaveLanded } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";
import { IMPORT_STACK_PLUGIN, TRANSFER_PLUGIN } from "./tools-collections.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type ExportFormat = "jpeg" | "png" | "tiff" | "original";
export type ExportPhotosArgs = {
  uuids: string[];
  folder: string;
  format: ExportFormat;
  quality?: number | undefined;
  bit_depth?: 8 | 16 | undefined;
  long_edge?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  on_existing?: OnExisting | undefined;
  remove_location?: boolean | undefined;
};
export type ImportPhotosArgs = {
  source: string;
  copy_to?: string | undefined;
  recursive?: boolean | undefined;
  resume_after?: string | undefined;
  folder_template?: string | undefined;
  name_template?: string | undefined;
  dry_run?: boolean | undefined;
  stack_gap_seconds?: number | undefined;
  separate_jpegs?: boolean | undefined;
};

type Failure = { item: string; code: string; message: string };

/** Clock and budget, injectable for the tests. */
export type Budget = { now: () => number; ms: number };
const realBudget = (): Budget => ({ now: () => performance.now(), ms: CALL_BUDGET_MS });

/**
 * Run `each` on the items in turn until the budget is spent (the first item always runs). A refusal
 * Lightroom answered becomes a failure and the next item runs; a command with no answer stops the call.
 * Returns the failures and the items not started. `start` is when the budget's clock started. With
 * `mayStop`, the time is up only before an item it allows: lr_import_photos never splits a stack group.
 */
export async function eachInBudget(
  items: readonly string[],
  budget: Budget,
  done: () => unknown,
  each: (item: string, i: number) => Promise<void>,
  start = budget.now(),
  mayStop: (i: number) => Promise<boolean> = async () => true,
): Promise<{ failed: Failure[]; left: string[] }> {
  const failed: Failure[] = [];
  for (const [i, item] of items.entries()) {
    if (i > 0 && budget.now() - start > budget.ms && (await mayStop(i))) return { failed, left: items.slice(i) };
    try {
      await each(item, i);
    } catch (err) {
      const e = toToolError(err);
      if (UNANSWERED.has(e.code)) {
        const maybe = mayHaveLanded(err);
        throw new ToolError(e.code, `${e.message} The call stopped at ${item}${maybe ? ", which Lightroom may still carry out" : ""}.`, e.recoverable, {
          ...(maybe ? { maybe_done: item } : {}),
          done: done(),
          failed,
          not_started: maybe ? items.slice(i + 1) : items.slice(i),
        });
      }
      failed.push({ item, code: e.code, message: e.message });
    }
  }
  return { failed, left: [] };
}

/** What the plugin gets: only the arguments that apply to the format; long_edge wins over width and height (defs-files.ts). */
export function exportPayload(a: ExportPhotosArgs): Omit<CommandPayloads["export_photo"], "photo_uuid"> {
  const resize = a.long_edge !== undefined ? { long_edge: a.long_edge } : a.width !== undefined && a.height !== undefined ? { width: a.width, height: a.height } : {};
  return {
    format: a.format,
    ...(a.format === "jpeg" && a.quality !== undefined ? { quality: a.quality } : {}),
    ...((a.format === "png" || a.format === "tiff") && a.bit_depth !== undefined ? { bit_depth: a.bit_depth } : {}),
    ...(a.format === "original" ? {} : resize),
    ...(a.remove_location !== undefined ? { remove_location: a.remove_location } : {}),
  };
}

export async function exportPhotos(ctx: ToolContext, args: ExportPhotosArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  return run(ctx, "lr_export_photos", args, async () => {
    const folder = expandHome(args.folder);
    const exportDir = ctx.deps.exportDir ?? defaultExportDir();
    const onExisting = args.on_existing ?? "rename";
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_export_photos", TRANSFER_PLUGIN, "it exports to a folder of your choice");
    const payload = exportPayload(args);
    return sessions.whenIdle("lr_export_photos", async () => {
      const exported: Array<{ uuid: string; filename: string | null; files: Placed[] }> = [];
      const { failed, left } = await eachInBudget(args.uuids, budget, () => exported, async (uuid) => {
        const r = await ctx.deps.client.request("export_photo", { photo_uuid: uuid, ...payload }, { timeoutMs: EXPORT_PHOTO_TIMEOUT_MS });
        if (payload.remove_location && r.remove_location !== true) {
          throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not know remove_location, so the file would keep the photo's position: it was not put in the folder. Restart Lightroom so it loads the current plugin.", false);
        }
        try {
          exported.push({ uuid, filename: r.filename ?? null, files: await placeExport(exportDir, r.dir, r.files, folder, onExisting) });
        } catch (err) {
          const keptIn = `What was not placed is kept in ${r.dir} until the engine next starts.`;
          throw new ToolError("MOVE_FAILED", `Lightroom exported ${r.filename ?? uuid}, but moving it into ${folder} failed: ${(err as Error).message} ${keptIn}`, false);
        }
      });
      const json = {
        folder,
        ...(payload.remove_location ? { location_removed: true } : {}),
        exported,
        failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
        ...(left.length > 0 ? { not_yet: left, next: `Time is up for this call: call again with uuids = not_yet (${left.length} photos) and the same other arguments.` } : {}),
      };
      return { json, log: { exported: exported.length, failed: failed.length, not_yet: left.length } };
    });
  });
}

/**
 * The files after the cursor in the sorted listing (issue #75). The cursor comes back from Claude, so
 * it is found in the listing, case-insensitively on Windows (its paths are), and refused when it is not
 * there: comparing it as a string put every file on one side when the case differed (review, 2026-10-11).
 */
function afterCursor(listed: string[], cursor: string): string[] {
  const key = (p: string) => (process.platform === "win32" ? path.normalize(p).toLowerCase() : path.normalize(p));
  const at = key(expandHome(cursor));
  const i = listed.findIndex((f) => key(f) === at);
  if (i < 0) {
    throw new ToolError("BAD_ARGUMENTS", `resume_after is not one of the files under the source: ${cursor}. Pass the resume_after the last call returned, or omit it to start from the first file.`, false);
  }
  return listed.slice(i + 1);
}

/**
 * The file Lightroom imports for `file`: the file itself, or its copy's path in copy_to, which with a
 * template needs the capture date (library\capture-date.ts, issue #139): a file with none fails alone.
 */
async function importTarget(file: string, source: string, copyTo: string | null, templates: ImportTemplates, dateOf: DateOf): Promise<{ path: string; date: CaptureDate | null }> {
  if (copyTo === null) return { path: file, date: null };
  const templated = templates.folder !== undefined || templates.name !== undefined;
  const date = templated ? await dateOf(file) : null;
  if (templated && date === null) {
    const why = "folder_template and name_template need the capture date, which the engine reads from NEF, DNG and the other TIFF-based raws, TIFF and JPEG only";
    throw new ToolError("NO_CAPTURE_DATE", `No capture date could be read from ${path.basename(file)}: ${why}. It was not copied or imported.`, false);
  }
  try {
    return { path: importDestination(file, source, copyTo, templates, date), date };
  } catch (err) {
    throw new ToolError("BAD_DESTINATION", `${(err as Error).message}. It was not copied or imported.`, false);
  }
}

const jpegsBeside = (jpegsOf: ImportListing["jpegsOf"], raw: string) => (jpegsOf.has(raw) ? { sidecar_jpegs: jpegsOf.get(raw) } : {});

/** The error of a call that stopped (eachInBudget), its failures naming their JPEGs as importTail does. */
function stoppedImport(err: unknown, jpegsOf: ImportListing["jpegsOf"]): unknown {
  const details = err instanceof ToolError ? (err.details as { failed?: readonly Failure[] } | undefined) : undefined;
  if (!(err instanceof ToolError) || !details?.failed) return err;
  return new ToolError(err.code, err.message, err.recoverable, { ...details, failed: details.failed.map((f) => ({ ...f, ...jpegsBeside(jpegsOf, f.item) })) });
}

/** The raw's capture date, else that of a JPEG of the same shot: the engine reads none from a CR3 or RAF. */
const pairDate = (read: DateOf, jpegsOf: ImportListing["jpegsOf"]): DateOf => async (file) => {
  let date = await read(file);
  for (const jpeg of jpegsOf.get(file) ?? []) date ??= await read(jpeg);
  return date;
};

/**
 * The failures as the import lists them, and `resume_after` with `not_yet` when the time ran out. A raw that failed
 * names the JPEGs left out with it (`sidecar_jpegs`, issue #283), as those were not imported either.
 */
function importTail(files: readonly string[], jpegsOf: ImportListing["jpegsOf"], failed: readonly Failure[], left: readonly string[]) {
  const next = `Time is up for this call: call again with resume_after = this resume_after and the same other arguments (${left.length} files left).`;
  return {
    failed: failed.map((f) => ({ file: f.item, code: f.code, message: f.message, ...jpegsBeside(jpegsOf, f.item) })),
    ...(left.length > 0 ? { not_yet: left.length, resume_after: files[files.length - left.length - 1], next } : {}),
  };
}

/** What one call imports with: the arguments read, and the stack groups (null without stack_gap_seconds). */
type Run = { files: readonly string[]; source: string; copyTo: string | null; templates: ImportTemplates; dateOf: DateOf; joins: ((i: number) => Promise<boolean>) | null };
const mayStop = (r: Run) => async (i: number) => r.joins === null || !(await r.joins(i));

/**
 * dry_run: where each file would go, read from the disk only (no copy, no bridge call), within the same budget
 * (Greptile, PR #263); with stack_gap_seconds, the `groups` of two or more files that would be stacked.
 */
async function plan(r: Run, budget: Budget, start: number) {
  const planned: Array<{ source: string; path: string; capture_date: string | null }> = [];
  const groups: string[][] = [];
  let group: string[] = [];
  const { failed, left } = await eachInBudget(r.files, budget, () => ({ planned, groups }), async (file, i) => {
    if (r.joins === null || !(await r.joins(i))) group = [];
    const t = await importTarget(file, r.source, r.copyTo, r.templates, r.dateOf);
    planned.push({ source: file, path: t.path, capture_date: t.date !== null ? `${t.date.yyyy}-${t.date.mm}-${t.date.dd} ${t.date.time}` : null });
    if (group.push(file) === 2) groups.push(group);
  }, start, mayStop(r));
  return { planned, failed, left, ...(r.joins !== null ? { groups } : {}) };
}

type StackRead = { position: number; count: number; top_uuid?: string | undefined } | false | undefined;
type Answer = { status: "imported" | "already"; uuid: string; stack?: StackRead };
const ALREADY = "it was in the catalog already, and Lightroom has no call that stacks photos already in the catalog: Photo > Stacking > Group into Stack in Lightroom does it";

/**
 * The stack groups of one import call (issue #139, decision D3 = A): the first photo of a group imported is its
 * top, and each later one goes below it (stack_with). One the catalog held already is not stacked (S11); a top
 * the catalog held already stays the top, which is [unverified].
 */
function stacker(joins: Run["joins"]) {
  let top: string | null = null;
  const notStacked: Array<{ source: string; uuid: string; reason: string }> = [];
  return {
    notStacked,
    /** The uuid files[i] is stacked with, or undefined when it starts a group (or its group's top did not import). */
    async before(i: number): Promise<string | undefined> {
      if (joins !== null && !(await joins(i))) top = null;
      return top ?? undefined;
    },
    /** The photo's stack for its result; a member that did not join the stack goes to notStacked. */
    after(file: string, r: Answer, stackWith: string | undefined): { top_uuid: string | null; position: number; count: number } | undefined {
      if (joins === null) return undefined;
      if (stackWith === undefined) top = r.uuid;
      else if (r.status === "already") notStacked.push({ source: file, uuid: r.uuid, reason: ALREADY });
      else if (r.stack) return { top_uuid: r.stack.top_uuid ?? null, position: r.stack.position, count: r.stack.count };
      else notStacked.push({ source: file, uuid: r.uuid, reason: `Lightroom imported it but read it back in no stack (stack_with ${stackWith})` });
      return undefined;
    },
  };
}

export async function importPhotos(ctx: ToolContext, args: ImportPhotosArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  return run(ctx, "lr_import_photos", args, async () => {
    const source = expandHome(args.source);
    const copyTo = args.copy_to !== undefined ? expandHome(args.copy_to) : null;
    const templates: ImportTemplates = { folder: args.folder_template, name: args.name_template };
    const rel = copyTo !== null ? path.relative(source, copyTo) : "..";
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      throw new ToolError("BAD_ARGUMENTS", "copy_to must not be the source folder or inside it.", false);
    }
    if (copyTo === null && (templates.folder !== undefined || templates.name !== undefined)) {
      throw new ToolError("BAD_ARGUMENTS", "folder_template and name_template need copy_to: the files are renamed only as they are copied.", false);
    }
    // The scan counts against the call's time (issue #75): a slow card reader or share spends it too.
    const start = budget.now();
    let listing: ImportListing;
    try {
      listing = await listForImport(source, args.recursive ?? true, args.separate_jpegs ?? false);
    } catch (err) {
      if (err instanceof ToolError) throw err; // a single JPEG whose raw is beside it
      throw new ToolError("NOT_FOUND", `Cannot read ${source}: ${(err as Error).message}`, false);
    }
    const { files: listed, jpegsOf } = listing;
    const files = args.resume_after !== undefined ? afterCursor(listed, args.resume_after) : listed;
    const dateOf = pairDate(datesOnce(), jpegsOf);
    const r: Run = { files, source, copyTo, templates, dateOf, joins: args.stack_gap_seconds !== undefined ? joinsPrevious(files, args.stack_gap_seconds, dateOf) : null };
    // Of the whole source, as `found` is, whatever resume_after.
    const skippedJpegs = [...jpegsOf.values()].flat().length;
    const skipped = skippedJpegs > 0 ? { skipped_sidecar_jpegs: skippedJpegs } : {};
    const head = { source, ...(copyTo !== null ? { copied_to: copyTo } : {}), found: listed.length, ...skipped };
    if (args.dry_run === true) {
      const { planned, failed, left, ...groups } = await plan(r, budget, start);
      const json = { ...head, dry_run: true, planned, ...groups, ...importTail(files, jpegsOf, failed, left) };
      return { json, log: { found: listed.length, ...skipped, planned: planned.length, failed: failed.length, not_yet: left.length, dry_run: true } };
    }
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_import_photos", TRANSFER_PLUGIN, "it imports photos");
    if (r.joins !== null) needPlugin(ctx, "lr_import_photos", IMPORT_STACK_PLUGIN, "stack_gap_seconds stacks photos as they are imported");
    return sessions.whenIdle("lr_import_photos", async () => {
      // source: the file found under `source`; path: the file the catalog holds (the copy, with copy_to) (issue #139).
      type Imported = { uuid: string; filename: string | null; path: string; source: string; capture_time: string | null; stack?: unknown; sidecar_jpegs_differ?: string[] };
      const imported: Imported[] = [];
      const already: Imported[] = [];
      const stacks = stacker(r.joins);
      const done = () => ({ imported, already_in_catalog: already, ...skipped });
      const { failed, left } = await eachInBudget(files, budget, done, async (file, i) => {
        const stackWith = await stacks.before(i);
        const target = (await importTarget(file, source, copyTo, templates, dateOf)).path;
        let differ: string[] = [];
        if (copyTo !== null) {
          try {
            ({ differ } = await copyForImport(file, target, jpegsOf.get(file)));
          } catch (err) {
            throw new ToolError("COPY_FAILED", (err as Error).message, false);
          }
        }
        const a = await ctx.deps.client.request("import_photo", { path: target, ...(stackWith !== undefined ? { stack_with: stackWith } : {}) }, { timeoutMs: IMPORT_PHOTO_TIMEOUT_MS });
        const stack = stacks.after(file, a, stackWith);
        (a.status === "imported" ? imported : already).push({ uuid: a.uuid, filename: a.filename ?? null, path: target, source: file, capture_time: a.capture_time ?? null, ...(stack ? { stack } : {}), ...(differ.length > 0 ? { sidecar_jpegs_differ: differ } : {}) });
      }, start, mayStop(r)).catch((err: unknown) => { throw stoppedImport(err, jpegsOf); });
      const stacked = r.joins !== null ? { not_stacked: stacks.notStacked } : {};
      const json = { ...head, imported, already_in_catalog: already, ...stacked, ...importTail(files, jpegsOf, failed, left) };
      return { json, log: { found: listed.length, ...skipped, imported: imported.length, already: already.length, failed: failed.length, not_yet: left.length, not_stacked: stacks.notStacked.length } };
    });
  });
}
