// The sidecars beside a proprietary raw, read and nothing else (GitHub issue #399, Jim's choice A: only read and compare,
// no changing and no restoring [stated: Jim, 2026-12-29, through the parity lead thread]). The path comes from the catalog or the user, never guessed; a
// link is refused, so the file read is the one beside the photo, and so is one over MAX_SIDECAR_BYTES. The .acr
// is Lightroom's own store for masks and AI results: only its size and time are told, its content is not read.

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { RAW_EXTENSIONS } from "./files.js";
import { sidecarsOf } from "./import-copy.js";

export const MAX_SIDECAR_BYTES = 8 * 1024 * 1024;

export type SidecarCode = "PHOTO_FILE_MISSING" | "METADATA_INSIDE_FILE" | "NOT_A_RAW" | "SIDECAR_UNREADABLE";
export class SidecarError extends Error {
  readonly code: SidecarCode;
  constructor(code: SidecarCode, message: string) {
    super(message);
    this.name = "SidecarError";
    this.code = code;
  }
}

export type SidecarAbout = { path: string; bytes: number; modified: string };
export type RawSidecars = { xmp: (SidecarAbout & { sha256: string; text: string }) | null; acr: SidecarAbout | null };

const EMBEDS = [".dng", ".jpg", ".jpeg", ".jpe", ".tif", ".tiff", ".psd", ".psb", ".png", ".heic", ".heif", ".hif", ".avif", ".jxl"];

/** A plain file's size and time. Throws on a link or anything else that is no file. */
async function about(file: string): Promise<SidecarAbout> {
  const s = await fs.lstat(file);
  if (!s.isFile()) throw new SidecarError("SIDECAR_UNREADABLE", `${file} is a link or a folder, not a file; it was not read.`);
  return { path: file, bytes: s.size, modified: s.mtime.toISOString() };
}

async function readXmp(file: string): Promise<NonNullable<RawSidecars["xmp"]>> {
  const a = await about(file);
  if (a.bytes > MAX_SIDECAR_BYTES) throw new SidecarError("SIDECAR_UNREADABLE", `${file} has ${a.bytes} bytes; more than ${MAX_SIDECAR_BYTES} are not read.`);
  const bytes = await fs.readFile(file);
  try {
    return { ...a, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    throw new SidecarError("SIDECAR_UNREADABLE", `${file} is not UTF-8 text.`);
  }
}

/** The .xmp and .acr beside `photo`, null where there is none. Throws SidecarError on a photo that has no sidecars of this kind. */
export async function readSidecars(photo: string): Promise<RawSidecars> {
  const ext = path.extname(photo).toLowerCase();
  if (EMBEDS.includes(ext)) throw new SidecarError("METADATA_INSIDE_FILE", `A ${ext} file keeps its settings inside itself, not in an .xmp beside it.`);
  if (!RAW_EXTENSIONS.includes(ext)) throw new SidecarError("NOT_A_RAW", `${path.basename(photo)} is not a raw file of a kind LrC-AVG knows.`);
  const there = await fs.lstat(photo).catch(() => null);
  if (!there?.isFile()) throw new SidecarError("PHOTO_FILE_MISSING", `There is no photo file at ${photo} (moved, on a drive that is not connected, or a link).`);
  const beside = await sidecarsOf(photo);
  const one = (end: string): string | undefined => beside.find((f) => f.toLowerCase().endsWith(end));
  const [xmp, acr] = [one(".xmp"), one(".acr")];
  return { xmp: xmp === undefined ? null : await readXmp(xmp), acr: acr === undefined ? null : await about(acr) };
}
