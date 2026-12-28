// lr_export_photos' `record` (GitHub issue #346): the rows of one call, made from what the export loop answered, and the
// file library\export-record.ts writes. A record that cannot be written never fails an export that was made.

import path from "node:path";
import { documentsFolder } from "../intents/index.js";
import { CATALOG_READ_TIMEOUT_MS, fileRows, writeExportRecord, type Placed, type RecordPhoto, type RecordRun } from "../library/index.js";
import type { ToolContext } from "./tools-shared.js";

/**
 * <Documents>\LrC-AVG\export-records, beside the looks: under %LOCALAPPDATA% Windows would keep a file Claude Desktop
 * writes in a folder of its own, where another AI app does not find it (intents\folder.ts, issue #180).
 */
export const defaultRecordDir = (): string => path.join(documentsFolder(), "LrC-AVG", "export-records");

/** Names asked for photos that failed; the rest stay null [inference: the figure, to end the call in time]. */
const MAX_NAMES = 50;

export type Exported = { uuid: string; filename: string | null; files: Placed[] };
export type Outcome = {
  exported: readonly Exported[];
  failed: ReadonlyArray<{ item: string; code: string; message: string }>;
  /** The photo Lightroom did not answer for: the call stopped there. */
  unanswered?: string | undefined;
};
export type RecordHead = { run: RecordRun; folder: string; format: string; preset: string | null };

/** A failed photo's file name, or null: Lightroom may not know the photo, or not answer. */
async function nameOf(ctx: ToolContext, uuid: string): Promise<string | null> {
  const r = await ctx.deps.client.request("get_metadata", { photo_uuid: uuid }, { timeoutMs: CATALOG_READ_TIMEOUT_MS }).catch(() => null);
  return typeof r?.filename === "string" ? r.filename : null;
}

/** A row for every photo of the call, in the order asked. */
async function rowsOf(ctx: ToolContext, uuids: readonly string[], o: Outcome): Promise<RecordPhoto[]> {
  const rows = new Map<string, RecordPhoto>();
  for (const e of o.exported) {
    const status = e.files.length > 0 && e.files.every((f) => f.status === "skipped") ? "skipped" : "exported";
    rows.set(e.uuid, { uuid: e.uuid, filename: e.filename, status, files: await fileRows(e.files) });
  }
  let asked = 0;
  for (const f of o.failed) {
    // After an unanswered command Lightroom is not asked again.
    const known = f.code !== "UNKNOWN_PHOTO" && o.unanswered === undefined && ++asked <= MAX_NAMES;
    rows.set(f.item, { uuid: f.item, filename: known ? await nameOf(ctx, f.item) : null, status: "failed", code: f.code, message: f.message, files: [] });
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
      catalog: ctx.deps.client.hello()?.catalog_path ?? null,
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
