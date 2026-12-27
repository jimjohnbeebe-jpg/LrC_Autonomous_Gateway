// Whether two pictures show one scene when their exposures differ by stops (GitHub issue #336, the brackets of
// lr_find_duplicates). dhash.ts cannot tell: a blown sky or a black shadow flips its bits. Here the picture is 16 x 16 grey
// cells, and only which of two neighbouring cells is the brighter counts, which no change of exposure alters, and only where
// both pictures show a clear difference: a pair that is blown out, black or nearly even in either one is left out.
// Measured on the camera previews of 101 NEFs of one shoot, brackets of 3 and 6 EV: the 77 pairs of one bracket agreed on 0.90 or
// more, of 974 pairs with another focal length 99 % on 0.89 or less; dHash gave up to 28 of 64 bits within a bracket
// [handle: docs\reports\phase11\BRACKETS-PRESETS.md "Measured before the run"].

import sharp from "sharp";

const SIDE = 16;
/** Grey levels (0-255): a smaller difference, or two cells both at or beyond DARK or BRIGHT, says nothing. */
const CLEAR = 4;
const DARK = 6;
const BRIGHT = 249;

export async function toneCells(image: Buffer): Promise<Uint8Array> {
  const { data, info } = await sharp(image).rotate().greyscale().resize(SIDE, SIDE, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  return Uint8Array.from({ length: SIDE * SIDE }, (_, i) => data[i * info.channels]!);
}

/** The share of neighbour pairs both pictures order alike (0 when none could be compared), and how many could, of 480. */
export function toneAgreement(a: Uint8Array, b: Uint8Array): { share: number; pairs: number } {
  let pairs = 0;
  let alike = 0;
  const clipped = (g: Uint8Array, i: number, j: number) => Math.max(g[i]!, g[j]!) <= DARK || Math.min(g[i]!, g[j]!) >= BRIGHT;
  const compare = (i: number, j: number): void => {
    const [da, db] = [a[i]! - a[j]!, b[i]! - b[j]!];
    if (Math.abs(da) < CLEAR || Math.abs(db) < CLEAR || clipped(a, i, j) || clipped(b, i, j)) return;
    pairs++;
    if (da > 0 === db > 0) alike++;
  };
  for (let i = 0; i < SIDE * SIDE; i++) {
    if (i % SIDE < SIDE - 1) compare(i, i + 1);
    if (i < SIDE * (SIDE - 1)) compare(i, i + SIDE);
  }
  return { share: pairs > 0 ? alike / pairs : 0, pairs };
}
