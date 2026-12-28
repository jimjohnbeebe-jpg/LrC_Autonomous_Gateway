// The picture of a photo file that Lightroom does not have yet (GitHub issue #405, lr_browse_files): a JPEG, TIFF or PNG
// as it is, a raw through the JPEG the camera put in it (raw-container.ts). For choosing photos only, and every result
// says so: it is the camera's own rendering, never a basis for an edit, which works on Lightroom's renders [stated: Jim,
// 2026-12-28, the parity plan's decision on #405]. Files are read into memory first, so that none on the card stays open.

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { boxToRect, type RegionBox } from "../metrics/index.js";
import { readRawContainer, type EmbeddedJpeg, type RawContainer } from "./raw-container.js";

/** What sharp reads by itself [handle: tests\camera-picture.test.ts for JPEG and PNG]. */
const PLAIN = new Set([".jpg", ".jpeg", ".jpe", ".png", ".tif", ".tiff", ".avif"]);
const NOT_READ = new Set([".heic", ".heif", ".hif", ".jxl", ".psd", ".psb"]);
const MAX_PLAIN_BYTES = 256 * 1024 * 1024;

export type CameraPicture = {
  jpeg: Buffer;
  width: number;
  height: number;
  /** `camera_jpeg`: the JPEG inside a raw; `file`: the photo file itself. */
  source: "camera_jpeg" | "file";
  /** The upright size of the picture this was made from. */
  full: { width: number; height: number };
  /** Output pixels per pixel of `full`. */
  scale: number;
  /** What the capture date and exposure are read from (library\capture-date.ts). */
  exif: Buffer;
};

/** Degrees clockwise of an orientation tag; the mirrored ones, which no camera writes [inference], are taken without the mirror. */
const TURN: Readonly<Record<number, number>> = { 3: 180, 4: 180, 5: 90, 6: 90, 7: 270, 8: 270 };

/** The smallest JPEG that is large enough, else the largest: a card is read faster. */
const enough = (jpegs: readonly EmbeddedJpeg[], edge: number): EmbeddedJpeg | undefined => jpegs.find((j) => Math.max(j.width, j.height) >= edge) ?? jpegs.at(-1);

async function rawPicture(raw: RawContainer, edge: number): Promise<{ bytes: Buffer; turn: number }> {
  const jpeg = enough(raw.jpegs, edge);
  if (!jpeg) throw new Error("the engine found no camera picture in this raw file");
  const bytes = await raw.bytes(jpeg);
  // The JPEG's own tag wins. Without one the raw's applies, unless the picture is on end already.
  const own = (await sharp(bytes).metadata()).orientation;
  const turn = own === undefined ? (TURN[raw.orientation ?? 1] ?? 0) : (TURN[own] ?? 0);
  return { bytes, turn: own === undefined && turn % 180 !== 0 && jpeg.height > jpeg.width ? 0 : turn };
}

/** `region`: only this box of the upright picture, never enlarged; the largest picture is then used. */
export async function cameraPicture(file: string, options: { longEdge: number; quality: number; region?: RegionBox | undefined }): Promise<CameraPicture> {
  const ext = path.extname(file).toLowerCase();
  if (NOT_READ.has(ext)) throw new Error(`the engine cannot show a ${ext} file before it is imported`);
  const plain = PLAIN.has(ext);
  let bytes: Buffer;
  let turn: number;
  let exif: Buffer;
  if (plain) {
    if ((await stat(file)).size > MAX_PLAIN_BYTES) throw new Error(`the file is larger than ${MAX_PLAIN_BYTES / 1024 / 1024} MB`);
    exif = bytes = await readFile(file);
    turn = TURN[(await sharp(bytes).metadata()).orientation ?? 1] ?? 0;
  } else {
    const raw = await readRawContainer(file);
    ({ bytes, turn } = await rawPicture(raw, options.region ? Infinity : options.longEdge));
    exif = raw.exif;
  }
  const meta = await sharp(bytes).metadata();
  const full = turn % 180 === 0 ? { width: meta.width, height: meta.height } : { width: meta.height, height: meta.width };
  const rect = options.region ? boxToRect(options.region, full.width, full.height) : null;
  const upright = sharp(bytes).rotate(turn);
  const { data, info } = await (rect ? upright.extract(rect) : upright)
    .resize({ width: options.longEdge, height: options.longEdge, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: options.quality })
    .toBuffer({ resolveWithObject: true });
  const scale = Math.round((info.width / (rect ?? full).width) * 1e4) / 1e4;
  return { jpeg: data, width: info.width, height: info.height, source: plain ? "file" : "camera_jpeg", full, scale, exif };
}
