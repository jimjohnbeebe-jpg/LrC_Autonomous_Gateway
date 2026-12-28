// Whether two renders of one photo show a difference at all (issue #361): both made small, so that JPEG noise averages
// out, and compared square by square.

import sharp from "sharp";

/** The long edge both are made: 1/40 of a 1600 px preview, so each square averages 40 x 40 of its pixels. */
const CELLS = 40;
/** 8-bit levels one square must differ by, in one channel [inference: noise of 12 levels averages to under 1]. */
const LEVELS = 3;

const small = (jpeg: Buffer) => sharp(jpeg).rotate().removeAlpha().toColourspace("srgb").resize(CELLS, CELLS, { fit: "inside", kernel: "lanczos3" }).raw().toBuffer({ resolveWithObject: true });

export async function rendersDiffer(before: Buffer, after: Buffer): Promise<boolean> {
  const [a, b] = await Promise.all([small(before), small(after)]);
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) return true;
  return a.data.some((v, i) => Math.abs(v - (b.data[i] as number)) >= LEVELS);
}
