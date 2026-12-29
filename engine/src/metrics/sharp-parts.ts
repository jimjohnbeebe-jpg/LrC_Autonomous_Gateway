// Whether anything in a photo is sharp (GitHub issue #401, the key photo of a scene). A portrait against a soft background is
// blurred for the most part and still in focus, so the whole picture's sharpness says little: here the picture is cut into
// tiles, and its sharpest ones count. Each is held against its own contrast, so that a dark photo is not called blurred.
// The figures are [inference].

import sharp from "sharp";
import { laplacianVariance, resampleLuma } from "./sharpness.js";

const TILES = 6;
/** The mean of this many of the sharpest: one tile alone can be a lamp or a piece of text. */
const BEST = 3;
/** Cached previews are about this large; enlarging them would only add blur. */
const EDGE = 320;
/** The least contrast (variance of 8-bit luma) a tile is held against: noise in a plain wall is no detail. */
const LEAST_VARIANCE = 60;

export async function sharpestParts(image: Buffer): Promise<number> {
  const { data, info } = await sharp(image).rotate().toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const grid = resampleLuma(data, info.width, info.height, info.channels, Math.min(EDGE, Math.max(info.width, info.height)));
  const values: number[] = [];
  for (let i = 0; i < TILES * TILES; i++) {
    const [x, y] = [i % TILES, Math.floor(i / TILES)];
    const rect = { left: (x * info.width) / TILES, top: (y * info.height) / TILES, width: info.width / TILES, height: info.height / TILES };
    const detail = laplacianVariance(grid, rect);
    if (detail === null) continue;
    const inside: number[] = [];
    for (let v = Math.floor(rect.top * grid.sy); v < Math.floor((rect.top + rect.height) * grid.sy); v++) for (let u = Math.floor(rect.left * grid.sx); u < Math.floor((rect.left + rect.width) * grid.sx); u++) inside.push(grid.data[v * grid.width + u] as number);
    const mean = inside.reduce((a, b) => a + b, 0) / inside.length;
    const variance = inside.reduce((a, b) => a + (b - mean) ** 2, 0) / inside.length;
    values.push(detail / Math.max(LEAST_VARIANCE, variance));
  }
  const best = values.sort((a, b) => b - a).slice(0, BEST);
  return best.length === 0 ? 0 : Math.round((best.reduce((a, b) => a + b, 0) / best.length) * 1000) / 1000;
}
