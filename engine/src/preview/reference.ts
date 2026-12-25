// A JPEG from disk as the reference cell of lr_compare_edits (GitHub issue #309, group 3; upstream's compare_edits
// `reference_path` [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/reference-jpeg.ts readReference]). Phase 10's
// references are catalog photos rendered by Lightroom (session\references.ts), so no code read a JPEG path before.
// Only read: made upright and no larger than the previews beside it, then measured as they are (measureImage). A network
// path is refused: the engine sends nothing over the network (PRD NFR-4).

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { measureImage, type Metrics } from "../metrics/index.js";
import { PreviewError } from "./service.js";

/** The largest file read [inference: the figure, above a full-size JPEG of a 45 MP camera]. */
const MAX_BYTES = 64 * 1024 * 1024;

export type ReferenceJpeg = { jpeg: Buffer; width: number; height: number; metrics: Metrics };

export async function readReferenceJpeg(file: string, longEdge: number, quality: number): Promise<ReferenceJpeg> {
  const refuse = (why: string): never => {
    throw new PreviewError("REFERENCE_UNREADABLE", `reference_path ${why}: ${file}. Nothing was changed.`, false);
  };
  if (!path.isAbsolute(file) || /^[\\/]{2}/.test(file) || !/\.jpe?g$/i.test(file)) refuse("must be the full path of a .jpg or .jpeg file on this computer");
  const info = await stat(file).catch((err: Error) => refuse(`cannot be read (${err.message})`));
  if (!info.isFile()) refuse("is not a file");
  if (info.size > MAX_BYTES) refuse(`is larger than ${MAX_BYTES / 1024 / 1024} MB`);
  try {
    const bytes = await readFile(file);
    if ((await sharp(bytes).metadata()).format !== "jpeg") refuse("does not hold a JPEG");
    const { data, info: size } = await sharp(bytes)
      .rotate()
      .resize({ width: longEdge, height: longEdge, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality })
      .toBuffer({ resolveWithObject: true });
    return { jpeg: data, width: size.width, height: size.height, metrics: await measureImage(data) };
  } catch (err) {
    if (err instanceof PreviewError) throw err;
    return refuse(`cannot be read as a JPEG (${(err as Error).message})`);
  }
}
