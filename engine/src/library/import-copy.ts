// The disk side of lr_import_photos' copy_to (GitHub issue #55), split from files.ts for issue #411: copyForImport()
// copies one photo to the path importDestination() gives (capture-date.ts), with its sidecars, and never overwrites: a
// file already there with the same contents (size, then SHA-256) is taken as the earlier copy, so calling again after a
// partial run goes on where it stopped.

import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { RAW_EXTENSIONS, exists, isJpeg, isSidecar, stemOf } from "./files.js";

/**
 * The sidecars beside a photo file ("photo.xmp" and "photo.acr" for "photo.nef", in any letter case), sorted. A JPEG beside a
 * raw of its name has none: they are the raw's, and a RAW+JPEG pair is not a group (issue #411).
 */
export async function sidecarsOf(file: string): Promise<string[]> {
  const dir = path.dirname(file);
  const beside = (await fs.readdir(dir)).map((name) => path.join(dir, name)).filter((f) => stemOf(f) === stemOf(file));
  if (isJpeg(file) && beside.some((f) => RAW_EXTENSIONS.includes(path.extname(f).toLowerCase()))) return [];
  return beside.filter(isSidecar).sort();
}

/** The path beside the copy `to` for a file of its group: the copy's name with that file's own extension. */
const besideCopy = (to: string, file: string): string => to.slice(0, to.length - path.extname(to).length) + path.extname(file);

/** Where the sidecars of `file` go when it is copied to `to`. */
export const sidecarCopies = async (file: string, to: string): Promise<string[]> => (await sidecarsOf(file)).map((s) => besideCopy(to, s));

/** The file's SHA-256, read as a stream. */
async function digest(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * Copy without overwriting; a file already at `to` with the same size and contents counts as the copy
 * (contents compared since CodeRabbit, PR #73). Throws on a different file there.
 */
async function copyOnce(from: string, to: string): Promise<"copied" | "already"> {
  const r = await copyMissing(from, to);
  if (r === "differs") throw nameTaken(to);
  return r;
}

const nameTaken = (to: string): Error => new Error(`a different file already has this name: ${to}`);

/** copyOnce, but a different file at `to` is left there and answered as "differs". */
async function copyMissing(from: string, to: string): Promise<"copied" | "already" | "differs"> {
  try {
    await fs.copyFile(from, to, constants.COPYFILE_EXCL);
    return "copied";
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    return (await sameContents(from, to)) ? "already" : "differs";
  }
}

async function sameContents(x: string, y: string): Promise<boolean> {
  const [a, b] = await Promise.all([fs.stat(x), fs.stat(y)]);
  return a.size === b.size && (await digest(x)) === (await digest(y));
}

/**
 * Copy `file` to `to` (capture-date.ts importDestination), with its sidecars; returns the copy's path. What goes with the
 * raw, its sidecars and `jpegs`, the JPEGs left out of the import beside it (raw-jpeg.ts), is copied before a new raw, so
 * that a different file at one of their places throws with nothing copied. Beside an earlier copy of the raw a missing
 * JPEG is made up for, and a different one is left as it is and named in `differ`: it may have been edited since, and the
 * raw is still to be found in the catalog. A sidecar missing there, as when an earlier call copied the raw but not its
 * sidecar, is made up for too (issue #75), but not when another differs: Lightroom may have written to the earlier copy's
 * since [inference: its "Automatically write changes into XMP" catalog setting], and the two would not belong together.
 */
export async function copyForImport(file: string, to: string, jpegs: readonly string[] = []): Promise<{ path: string; copied: boolean; differ: string[] }> {
  await fs.mkdir(path.dirname(to), { recursive: true });
  const sidecars = await sidecarsOf(file);
  const beside = (f: string) => besideCopy(to, f);
  const differs = async (f: string) => (await exists(beside(f))) && !(await sameContents(f, beside(f)));
  if (!(await exists(to))) {
    // All of them checked before any is copied: a raw may have both a .JPG and a .jpeg (Greptile, PR #311).
    const group = [...jpegs, ...sidecars];
    for (const f of group) if (await differs(f)) throw nameTaken(beside(f));
    for (const f of group) await copyOnce(f, beside(f));
    return { path: to, copied: (await copyOnce(file, to)) === "copied", differ: [] };
  }
  await copyOnce(file, to);
  const differ: string[] = [];
  for (const jpeg of jpegs) if ((await copyMissing(jpeg, beside(jpeg))) === "differs") differ.push(beside(jpeg));
  for (const s of sidecars) if (await differs(s)) return { path: to, copied: false, differ };
  for (const s of sidecars) await copyMissing(s, beside(s));
  return { path: to, copied: false, differ };
}
