// RAW+JPEG pairs in lr_import_photos (GitHub issue #283), rewritten from Automaat/lightroom-mcp@b7c2ad1 (PR #464) and
// @c01bb3c (PR #467), plugin/LightroomMCP.lrplugin/HandlerImport.lua. A camera shooting RAW+JPEG writes two files per
// shot. Adding the raw also records the JPEG beside it as the raw's sidecar, so the JPEG is left out of the import; it
// records none when the two names differ in case, or for a DNG, so those JPEGs are imported as photos of their own
// [upstream claim: Automaat/lightroom-mcp PR #464, LrC 15.6]. Lightroom 16.1 on Windows recorded the JPEG for a NEF
// [handle: docs\reports\phase11\IMPORT-STACKS.md, 2026-12-23].
// The SDK does not expose Lightroom's preference "Treat JPEG files next to raw files as separate photos" [upstream
// claim: the same PR], so separate_jpegs asks for it.

import fs from "node:fs/promises";
import path from "node:path";
import { ToolError } from "../mcp/errors.js";
import { RAW_EXTENSIONS, importFiles } from "./files.js";

/** The files to import, and the JPEGs left out, by the raw they belong to. */
export type ImportListing = { files: string[]; jpegsOf: ReadonlyMap<string, readonly string[]> };

const JPEG = new Set([".jpg", ".jpeg", ".jpe"]);
const RAW = new Set(RAW_EXTENSIONS);
const extension = (file: string): string => path.extname(file).toLowerCase();
const stem = (file: string): string => file.slice(0, file.length - path.extname(file).length);

/** `listed` without each JPEG that has a raw of exactly the same path but for the extension. */
export function pairJpegs(listed: readonly string[]): ImportListing {
  const raws = new Map<string, string>();
  for (const file of listed) if (RAW.has(extension(file)) && !raws.has(stem(file))) raws.set(stem(file), file);
  const files: string[] = [];
  const jpegsOf = new Map<string, string[]>();
  for (const file of listed) {
    const raw = JPEG.has(extension(file)) ? raws.get(stem(file)) : undefined;
    if (raw === undefined) files.push(file);
    else jpegsOf.set(raw, [...(jpegsOf.get(raw) ?? []), file]);
  }
  return { files, jpegsOf };
}

/** The files in `file`'s folder that share its name but for the extension, compared as the disk spells them. */
async function sameStem(file: string): Promise<string[]> {
  const dir = path.dirname(file);
  const names = await fs.readdir(dir);
  const typed = path.basename(file);
  // Windows opens a file whatever the case typed, but the pair is decided by the names on disk.
  const onDisk = names.includes(typed) ? typed : (names.find((n) => n.toLowerCase() === typed.toLowerCase()) ?? typed);
  const same = names.filter((n) => stem(n) === stem(onDisk)).map((n) => path.join(dir, n));
  const isFile = await Promise.all(same.map((f) => fs.stat(f).then((s) => s.isFile(), () => false)));
  return same.filter((_, i) => isFile[i]);
}

/**
 * What lr_import_photos imports from `source`, pairs taken as one photo unless `separateJpegs`. A single JPEG whose
 * raw is beside it is refused, naming the raw; a single raw brings the JPEGs beside it, as a folder's raws do.
 */
export async function listForImport(source: string, recursive: boolean, separateJpegs: boolean): Promise<ImportListing> {
  const listed = await importFiles(source, recursive);
  if (separateJpegs) return { files: listed, jpegsOf: new Map() };
  if (listed[0] !== source) return pairJpegs(listed); // a folder: its files' paths are longer than its own
  if (JPEG.has(extension(source))) {
    const raw = (await sameStem(source)).find((f) => RAW.has(extension(f)));
    if (raw === undefined) return { files: listed, jpegsOf: new Map() };
    throw new ToolError(
      "PAIRED_JPEG",
      `${source} has a raw file of the same name: ${raw}. Nothing was imported. Import the raw instead: the JPEG beside it is left out of the import, and copied along with copy_to. To add the JPEG as a photo of its own, set separate_jpegs to true.`,
      false,
    );
  }
  const jpegs = RAW.has(extension(source)) ? (await sameStem(source)).filter((f) => JPEG.has(extension(f))) : [];
  return { files: listed, jpegsOf: new Map(jpegs.length > 0 ? [[source, jpegs]] : []) };
}
