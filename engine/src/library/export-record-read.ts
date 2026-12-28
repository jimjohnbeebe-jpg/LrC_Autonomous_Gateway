// Finding a photo's exported file again (GitHub issue #401), from the export records of issue #346 (docs\EXPORT_RECORD.md).
// A photo is often exported more than once, and a later export can write over a file an older record names. So the newest
// record that has a file of the photo counts, and that file only while no newer record gave the same path to another photo.

import fs from "node:fs/promises";
import path from "node:path";
import { exportRecordSchema, type ExportRecord } from "./export-record.js";

/** What sharp opens of Lightroom's export formats; a PSD, DNG, JPEG XL or raw is not measured. */
const MEASURED = /\.(jpe?g|png|tiff?|avif)$/i;

export type ExportedFile = { path: string; bytes: number | null; settings_hash?: string | undefined };
export type FoundExports = {
  /** The newest file of each photo, by uuid. */
  files: Map<string, ExportedFile>;
  /** Photos whose newest file is now another photo's. */
  replaced: Set<string>;
  /** Photos whose newest file has a format that is not measured. */
  other_format: Set<string>;
  /** Records looked at, and files in the folder that are no record this engine can read. */
  records: number;
  unreadable: number;
};

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const plain = (folder: string): string => folder.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();
const inFolder = (file: string, folder: string): boolean => plain(file).startsWith(`${plain(folder)}\\`);

async function readAll(dir: string): Promise<{ records: ExportRecord[]; unreadable: number }> {
  const names = await fs.readdir(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const records: ExportRecord[] = [];
  let unreadable = 0;
  for (const name of names.filter((n) => /\.json$/i.test(n))) {
    try {
      records.push(exportRecordSchema.parse(JSON.parse(await fs.readFile(path.join(dir, name), "utf8"))));
    } catch {
      unreadable++;
    }
  }
  records.sort((a, b) => Date.parse(b.created) - Date.parse(a.created) || b.part - a.part);
  return { records, unreadable };
}

/** `folder`: only files inside it. A record of another catalog is left out: a uuid means nothing there. */
export async function newestExports(dir: string, uuids: ReadonlySet<string>, catalog: string | undefined, folder?: string): Promise<FoundExports> {
  const { records, unreadable } = await readAll(dir);
  const out: FoundExports = { files: new Map(), replaced: new Set(), other_format: new Set(), records: 0, unreadable };
  /** Path -> the photo the newest record gave it to, whatever its catalog. */
  const holder = new Map<string, string>();
  for (const r of records) {
    const ours = r.catalog === null || catalog === undefined || same(r.catalog, catalog);
    if (ours) out.records++;
    for (const photo of r.photos) {
      const written = photo.files.filter((f) => f.status !== "skipped");
      const key = `${(r.catalog ?? "").toLowerCase()}|${photo.uuid}`;
      const [lost, held] = [written.filter((f) => (holder.get(plain(f.path)) ?? key) !== key), written.filter((f) => (holder.get(plain(f.path)) ?? key) === key)];
      for (const f of held) holder.set(plain(f.path), key);
      // The newest export decides, also when it cannot be measured: an older one is no longer what goes out (Greptile, PR #462).
      if (!ours || !uuids.has(photo.uuid) || out.files.has(photo.uuid) || out.replaced.has(photo.uuid) || out.other_format.has(photo.uuid)) continue;
      const wanted = (list: typeof written) => list.filter((f) => folder === undefined || inFolder(f.path, folder));
      const file = wanted(held).find((f) => MEASURED.test(f.path));
      if (file) out.files.set(photo.uuid, { path: file.path, bytes: file.bytes, settings_hash: photo.settings_hash });
      else if (wanted(lost).some((f) => MEASURED.test(f.path))) out.replaced.add(photo.uuid);
      else if (wanted(written).length > 0) out.other_format.add(photo.uuid);
    }
  }
  return out;
}
