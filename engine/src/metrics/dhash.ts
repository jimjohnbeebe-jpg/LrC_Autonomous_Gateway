// A 64-bit difference hash of a preview (issue #309 group 3, lr_find_duplicates): the image as 9 x 8 grey cells, one bit
// per horizontal neighbour pair, 1 where the left cell is the brighter [upstream claim: Automaat/lightroom-mcp@c1cda03
// server/src/duplicate-groups.ts hashPreview, which averages the cells itself; here sharp does]. Two frames of one scene
// differ in few bits; the hash knows nothing of sharpness or exposure.

import sharp from "sharp";

export async function dHash(image: Buffer): Promise<bigint> {
  const { data, info } = await sharp(image).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const cell = (x: number, y: number): number => data[(y * 9 + x) * info.channels]!;
  let hash = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) hash = (hash << 1n) | (cell(x, y) > cell(x + 1, y) ? 1n : 0n);
  return hash;
}

/** How many of the 64 bits differ. */
export const hashDistance = (a: bigint, b: bigint): number => (a ^ b).toString(2).replaceAll("0", "").length;
