// lr_export_metadata (GitHub issue #218 row 8; upstream's export_photo_metadata [upstream claim:
// Automaat/lightroom-mcp@1040453 plugin/LightroomMCP.lrplugin/HandlerExport.lua:198-300]): the catalog metadata of
// many photos as one JSON file, so a script can read it without it passing through the chat. Here the engine writes the
// file (growing-file.ts: nothing is ever overwritten): it reads each photo with get_metadata (tools-metadata.ts
// readMetadata, so a record is what lr_get_metadata answers, keyword paths included). `develop` (issue #309; upstream's
// export_develop_settings [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/tool-contracts.ts:2194-2220]) adds
// the Develop settings, all or chosen canonical names. Reads only the catalog.
//
// Issue #369: up to MAX_EXPORTED photos, over as many calls as it takes. A call works for the call budget; `export_id` goes
// on with the same file. The answer stays small: it counts the photos left, it does not list them.

import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { CALL_BUDGET_MS, expandHome, isAbsoluteFolder } from "../library/index.js";
import { ToolError } from "./errors.js";
import { GrowingFile } from "./growing-file.js";
import { PhotoList, namesSource, type SourceArgs } from "./photo-source.js";
import { readMetadata } from "./tools-metadata.js";
import { run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type ExportMetadataArgs = Omit<SourceArgs, "folder"> & {
  uuids?: string[] | undefined;
  from_folder?: string | undefined;
  folder?: string | undefined;
  develop?: boolean | string[] | undefined;
  export_id?: string | undefined;
};

/** A wedding or a trip in one file [inference: the figure]. */
export const MAX_EXPORTED = 5000;
export const KEEP_MS = 4 * 3_600_000;
/** Read, then written, this many at a time: what a lost connection costs is at most one such part [inference: the figure]. */
const PART = 50;

type Open = {
  id: string;
  until: number;
  busy: boolean;
  catalog: string | undefined;
  list: PhotoList | null;
  uuids: string[] | null;
  names: string[] | null;
  develop: boolean;
  next: number;
  exported: number;
  failed: number;
  file: GrowingFile;
};
/** The exports not ended yet, by their export_id: one that is started leaves the others as they are (Greptile, PR #464). */
const kept = new WeakMap<ToolContext, Map<string, Open>>();
const keptOf = (ctx: ToolContext): Map<string, Open> => {
  const all = kept.get(ctx) ?? new Map<string, Open>();
  kept.set(ctx, all);
  for (const [id, e] of all) if (!e.busy && e.until <= Date.now()) all.delete(id);
  return all;
};

/** Where the file goes when the user names no folder: beside the plugin's exports (library\files.ts defaultExportDir). */
export const defaultMetadataDir = (): string => path.join(os.tmpdir(), "LrC-AVG", "metadata");

/** The canonical names of `develop`, or null for all of them; a name no pipeline has is refused before anything is read. */
function chosenNames(ctx: ToolContext, develop: ExportMetadataArgs["develop"]): string[] | null {
  if (!Array.isArray(develop)) return null;
  const known = new Set(ctx.deps.map.names());
  const unknown = develop.filter((n) => !known.has(n));
  if (unknown.length > 0) throw new ToolError("UNKNOWN_PARAMETER", `Unknown parameter ${unknown.map((n) => `"${n}"`).join(", ")}; no file was written. The valid names are the keys of \`settings\` in lr_get_active_photo_context.`, false, { parameters: unknown });
  return develop;
}

/** A photo's record with only the chosen canonical settings: no SDK table, nor any other part lr_get_metadata raw decodes. */
function onlyNamed(photo: Record<string, unknown>, names: readonly string[]): Record<string, unknown> {
  const { process_version, pipeline, settings, settings_error } = photo["develop"] as { settings: Record<string, unknown> | null } & Record<string, unknown>;
  const chosen = settings && Object.fromEntries(names.filter((n) => n in settings).map((n) => [n, settings[n]]));
  return { ...photo, develop: { process_version, pipeline, settings: chosen, settings_error } }; // the file is JSON, which leaves out what is undefined
}

function begin(ctx: ToolContext, args: ExportMetadataArgs): Open {
  if (args.folder !== undefined && !isAbsoluteFolder(args.folder)) throw new ToolError("BAD_ARGUMENTS", "folder must be an absolute path (D:\\Exports) or start with ~.", false);
  const dir = args.folder !== undefined ? expandHome(args.folder) : defaultMetadataDir();
  const names = chosenNames(ctx, args.develop);
  const started = ctx.now().toISOString();
  const { from_folder, folder: _to, uuids, develop: _develop, export_id: _id, ...source } = args;
  return {
    id: randomUUID(), until: 0, busy: false, catalog: undefined, uuids: uuids ?? null, names, develop: names !== null || args.develop === true, next: 0, exported: 0, failed: 0,
    list: uuids ? null : new PhotoList(ctx.deps.client, { ...source, folder: from_folder }, MAX_EXPORTED),
    file: new GrowingFile(path.join(dir, `lrc-avg-metadata-${started.replace(/[:.]/g, "-")}.json`), started),
  };
}

function goOn(ctx: ToolContext, id: string): Open {
  const e = keptOf(ctx).get(id);
  if (!e) throw new ToolError("EXPORT_EXPIRED", "This export is no longer kept. Its file holds what was written. Start a new one: call lr_export_metadata without export_id.", true);
  if (e.busy) throw new ToolError("BUSY", "This export is still being worked on by another call. Call again in a few seconds.", true);
  return e;
}

/** Reads and writes parts until all are done or the time is up; at least one part a call. */
async function work(ctx: ToolContext, e: Open, deadline: number): Promise<Array<Record<string, unknown>>> {
  const failed: Array<Record<string, unknown>> = [];
  if (e.list) {
    while (!e.list.complete) {
      await e.list.next();
      if (Date.now() >= deadline) break;
    }
    if (!e.list.complete) return failed;
    e.uuids = e.list.photos.flatMap((p) => (p.uuid !== undefined ? [p.uuid] : []));
    e.list = null;
  }
  const uuids = e.uuids as string[];
  if (uuids.length === 0) throw new ToolError("NO_PHOTOS", "There are no photos to export there.", false);
  do {
    const read = await readMetadata(ctx, uuids.slice(e.next, e.next + PART), deadline, e.develop, e.catalog);
    await e.file.add(e.names ? read.photos.map((p) => onlyNamed(p, e.names as string[])) : read.photos);
    e.next += read.photos.length + read.failed.length;
    e.exported += read.photos.length;
    e.failed += read.failed.length;
    failed.push(...read.failed);
  } while (e.next < uuids.length && Date.now() < deadline);
  return failed;
}

export async function exportMetadata(ctx: ToolContext, args: ExportMetadataArgs, budgetMs = CALL_BUDGET_MS): Promise<ToolOutput> {
  return run(ctx, "lr_export_metadata", args, async () => {
    const e = args.export_id !== undefined ? goOn(ctx, args.export_id) : begin(ctx, args);
    await ctx.deps.ensureBridge();
    e.catalog ??= ctx.deps.client.hello()?.catalog_path;
    e.busy = true;
    keptOf(ctx).set(e.id, e);
    try {
      const failed = await work(ctx, e, Date.now() + budgetMs);
      const total = e.uuids?.length ?? e.list?.count ?? 0;
      const left = e.uuids ? total - e.next : total;
      if (left === 0) keptOf(ctx).delete(e.id);
      const notYet = left > 0 ? { export_id: e.id, not_yet: left, next: `${left} of ${total} photos are not in the file yet. Call again with only export_id "${e.id}": it goes on with the same file.` } : {};
      return { json: { file: e.file.file, complete: left === 0, exported: e.exported, ...(e.failed > failed.length ? { failed_before: e.failed - failed.length } : {}), failed, ...notYet }, log: { file: e.file.file, exported: e.exported, failed: e.failed, not_yet: left } };
    } finally {
      e.busy = false;
      e.until = Date.now() + KEEP_MS;
    }
  });
}

/** Which photos `args` name besides uuids. */
export const namesPhotos = ({ from_folder, folder: _to, ...rest }: ExportMetadataArgs): boolean => namesSource({ ...rest, folder: from_folder });
