// lr_export_photos' `record` (GitHub issue #346): the rows of one call, made from what the export loop answered, and the
// file library\export-record.ts writes. A record that cannot be written never fails an export that was made.

import path from "node:path";
import { UNANSWERED } from "../sync/target.js";
import { documentsFolder } from "../intents/index.js";
import { fileRows, writeExportRecord, type Placed, type RecordPhoto, type RecordRun } from "../library/index.js";
import { toToolError } from "./errors.js";
import type { ToolContext } from "./tools-shared.js";

/**
 * <Documents>\LrC-AVG\export-records, beside the looks: under %LOCALAPPDATA% Windows would keep a file Claude Desktop
 * writes in a folder of its own, where another AI app does not find it (intents\folder.ts, issue #180).
 */
export const defaultRecordDir = (): string => path.join(documentsFolder(), "LrC-AVG", "export-records");

/** How long all names of failed photos may take together; the rest stay null [inference: the figure, to end the call in time]. */
const NAMES_MS = 3000;

export type Exported = { uuid: string; filename: string | null; copy_name?: string; files: Placed[] };
export type Outcome = {
  exported: readonly Exported[];
  failed: ReadonlyArray<{ item: string; code: string; message: string }>;
  /** The photo Lightroom did not answer for: the call stopped there. */
  unanswered?: string | undefined;
  /** settingsHash of each photo as it was exported. */
  hashes?: ReadonlyMap<string, string> | undefined;
  /** The files a failed photo put in the folder before it failed: they hold it, whatever an older record says of the path (Greptile, PR #435). */
  partly?: ReadonlyMap<string, Placed[]>;
};
/** `catalog`: the one open when the export began; a connection lost since then no longer says (Greptile, PR #461). */
export type RecordHead = { run: RecordRun; catalog: string | null; folder: string; format: string; preset: string | null };

/**
 * The file names of the photos that failed. All of them share NAMES_MS, and the first read Lightroom does not answer is the
 * last: a name is not worth holding up the next edit (Greptile, PR #430).
 */
async function namesOf(ctx: ToolContext, uuids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const end = performance.now() + NAMES_MS;
  for (const uuid of uuids) {
    const left = Math.round(end - performance.now());
    if (left <= 0) break;
    try {
      const { filename } = await ctx.deps.client.request("get_metadata", { photo_uuid: uuid }, { timeoutMs: left });
      if (typeof filename === "string") names.set(uuid, filename);
    } catch (err) {
      if (UNANSWERED.has(toToolError(err).code)) break;
    }
  }
  return names;
}

/** A row for every photo of the call, in the order asked. */
async function rowsOf(ctx: ToolContext, uuids: readonly string[], o: Outcome): Promise<RecordPhoto[]> {
  const rows = new Map<string, RecordPhoto>();
  for (const e of o.exported) {
    const status = e.files.length > 0 && e.files.every((f) => f.status === "skipped") ? "skipped" : "exported";
    rows.set(e.uuid, { uuid: e.uuid, filename: e.filename, ...(e.copy_name !== undefined ? { copy_name: e.copy_name } : {}), status, files: await fileRows(e.files), ...(o.hashes?.has(e.uuid) ? { settings_hash: o.hashes.get(e.uuid) } : {}) });
  }
  // After an unanswered command Lightroom is not asked again.
  const known = o.unanswered === undefined ? o.failed.filter((f) => f.code !== "UNKNOWN_PHOTO").map((f) => f.item) : [];
  const names = await namesOf(ctx, known);
  for (const f of o.failed) {
    rows.set(f.item, { uuid: f.item, filename: names.get(f.item) ?? null, status: "failed", code: f.code, message: f.message, files: await fileRows(o.partly?.get(f.item) ?? []) });
  }
  if (o.unanswered !== undefined) rows.set(o.unanswered, { uuid: o.unanswered, filename: null, status: "unknown", files: [] });
  return uuids.map((uuid) => rows.get(uuid) ?? { uuid, filename: null, status: "not_started", files: [] });
}

/** Writes the record of one call: its path for the answer, or why there is none. */
export async function recordExport(ctx: ToolContext, head: RecordHead, uuids: readonly string[], outcome: Outcome): Promise<{ record: string } | { record_error: string }> {
  try {
    const file = await writeExportRecord(ctx.deps.exportRecordDir ?? defaultRecordDir(), {
      ...head.run,
      created: ctx.now().toISOString(),
      catalog: head.catalog ?? ctx.deps.client.hello()?.catalog_path ?? null,
      folder: head.folder,
      requested: { format: head.format, preset: head.preset },
      engine_version: ctx.deps.engineVersion ?? null,
      photos: await rowsOf(ctx, uuids, outcome),
    });
    return { record: file };
  } catch (err) {
    return { record_error: `No export record was written: ${(err as Error).message}` };
  }
}
