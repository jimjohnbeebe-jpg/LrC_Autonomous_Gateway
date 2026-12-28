// The export record (GitHub issue #346): one JSON file for each lr_export_photos call that asks for it, which says which
// file came from which photo, so that a client's "I want IMG_0042-Edit-3.jpg" finds the photo again (issue #367). It goes
// into LrC-AVG's own folder, never beside the exports, where it could be sent to the client by mistake [stated: Jim,
// 2026-12-28, issue #346]. Format: docs\EXPORT_RECORD.md; `version` goes up when a reader of the old one would misread it.
//
// A run that ran out of time and is continued has a file for each call, with one `run_id` and `part` 1, 2, ...: no file is
// ever written twice, and what an earlier call put down stays, whatever happens to a later one. A photo that waits for the
// next call has the status not_started in the one and its result in the other: the latest part wins.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { isJpeg, type Placed } from "./files.js";

export const RECORD_FORMAT = "lrc-avg-export-record";
export const RECORD_VERSION = 1;

const fileRow = z.object({
  path: z.string(),
  /** skipped: a file of that name was there and was kept, so it need not hold this photo. */
  status: z.enum(["written", "renamed", "overwritten", "skipped"]),
  /** The extension without its dot, lower case. */
  format: z.string(),
  /** Pixels as the file is shown, its EXIF rotation applied; null for a skipped file, a raw and a sidecar. */
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  bytes: z.number().int().nullable(),
});
const photoRow = z.object({
  uuid: z.string(),
  /** The photo's own file name in the catalog; null when Lightroom did not give it. */
  filename: z.string().nullable(),
  /** A virtual copy's name (issue #399). */
  copy_name: z.string().optional(),
  /** unknown: Lightroom did not answer, so the export may still have been made. */
  status: z.enum(["exported", "skipped", "failed", "not_started", "unknown"]),
  code: z.string().optional(),
  message: z.string().optional(),
  files: z.array(fileRow),
  /** params\fingerprint.ts settingsHash of the photo's Develop settings, read just before its export; absent when they could not be read. */
  settings_hash: z.string().optional(),
});
export const exportRecordSchema = z.object({
  format: z.literal(RECORD_FORMAT),
  version: z.literal(RECORD_VERSION),
  run_id: z.string(),
  part: z.number().int().min(1),
  created: z.iso.datetime(),
  /** The open catalog's file: a uuid means nothing in another one. Null when the plugin did not say. */
  catalog: z.string().nullable(),
  folder: z.string(),
  requested: z.object({ format: z.string(), preset: z.string().nullable() }),
  engine_version: z.string().nullable(),
  photos: z.array(photoRow),
});
export type ExportRecord = z.infer<typeof exportRecordSchema>;
export type RecordPhoto = ExportRecord["photos"][number];
/** Which run a record belongs to. */
export type RecordRun = { run_id: string; part: number };
export const newRun = (): RecordRun => ({ run_id: randomUUID(), part: 1 });

/** The size of a picture sharp opens; a raw's would be that of a small picture inside it, so it is not asked. */
async function sizeOf(file: string): Promise<{ width: number | null; height: number | null }> {
  if (!isJpeg(file) && !/\.(png|tiff?|avif)$/i.test(file)) return { width: null, height: null };
  try {
    const { autoOrient } = await sharp(file, { limitInputPixels: false }).metadata();
    return { width: autoOrient.width, height: autoOrient.height };
  } catch {
    return { width: null, height: null }; // a file already moved away, or one sharp cannot read: the row stays
  }
}

/** The rows of the files placed for one photo. */
export async function fileRows(placed: readonly Placed[]): Promise<RecordPhoto["files"]> {
  return Promise.all(
    placed.map(async ({ file, status }) => {
      const ours = status !== "skipped";
      const size = ours ? await sizeOf(file) : { width: null, height: null };
      const bytes = ours ? await fs.stat(file).then((s) => s.size, () => null) : null;
      return { path: file, status, format: path.extname(file).slice(1).toLowerCase(), ...size, bytes };
    }),
  );
}

/** Every record in `dir`, and the names of the files there that could not be read as one. No folder yet is no records. */
export async function readExportRecords(dir: string): Promise<{ records: ExportRecord[]; unreadable: string[] }> {
  const names = await fs.readdir(dir).catch((err: NodeJS.ErrnoException) => (err.code === "ENOENT" ? [] : Promise.reject(err)));
  const records: ExportRecord[] = [];
  const unreadable: string[] = [];
  for (const name of names.filter((n) => /\.json$/i.test(n)).sort()) {
    try {
      records.push(exportRecordSchema.parse(JSON.parse(await fs.readFile(path.join(dir, name), "utf8"))));
    } catch {
      unreadable.push(name);
    }
  }
  return { records, unreadable };
}

/** Write the record into `dir` (made if missing) and return its path. "wx" fails on a file that is there: none is overwritten. */
export async function writeExportRecord(dir: string, body: Omit<ExportRecord, "format" | "version">): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `export-${body.created.replace(/[:.]/g, "-")}-${body.run_id.slice(0, 8)}-part${body.part}.json`);
  await fs.writeFile(file, `${JSON.stringify({ format: RECORD_FORMAT, version: RECORD_VERSION, ...body }, null, 2)}\n`, { flag: "wx" });
  return file;
}
