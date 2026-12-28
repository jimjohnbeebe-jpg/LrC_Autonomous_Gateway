// One small, even patch inside a region's box (issue #420): the region's colour is measured there, so hair,
// background and blown pixels elsewhere in the box do not count. The patch is chosen once (session\patches.ts keeps it)
// from a grid of squares, by the lowest score, in 8-bit levels:
//   spread    how uneven it is: the root mean square of the three channels' standard deviations
//   clipped   the % of its pixels that hold no colour any more: two or more channels >= 253 (compute.ts
//             clip_high_tone_pct) or all three <= 2. One channel at its limit is a clean, saturated colour, and counts
//             as good [handle: https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/420, scope 3]
//   distance  0 in the middle of the box to CENTER_WEIGHT at its edge
// The sizes and weights are ours [inference]; tests\metrics-patch.test.ts has the cases they must get right.

import { boxToRect, type PixelRect, type RegionBox } from "./regions.js";
import { accumulate } from "./stats.js";
import { round } from "./types.js";

/** Two JPEG blocks of 8 px a side: previews are JPEG, and a smaller patch may be one block's average [inference]. */
export const PATCH_MIN_PX = 16;
const PATCH_MAX_PX = 64;
/** A patch is a quarter of the box's short side, within the two limits. */
const PATCH_SHARE = 4;
/** Squares tried along each side of the box, the middle one included. */
const GRID = 9;
const CENTER_WEIGHT = 20;
/** Above this spread even the best patch is not one colour, and the result says so [inference]. */
export const EVEN_SPREAD = 12;

/** `box` in 0-1 of the image, on whole pixels of the render it was chosen on. */
export type Patch = { box: RegionBox; spread: number; clipped_pct: number };

const deviation = (levels: Float64Array, pixels: number): number => {
  let sum = 0;
  let squares = 0;
  for (let v = 0; v < levels.length; v++) {
    sum += (levels[v] as number) * v;
    squares += (levels[v] as number) * v * v;
  }
  return Math.sqrt(Math.max(0, squares / pixels - (sum / pixels) ** 2));
};

/** GRID starts, evenly spaced from `from` to the last that fits. */
const starts = (from: number, length: number, side: number): number[] => [...new Set(Array.from({ length: GRID }, (_, i) => from + Math.round(((length - side) * i) / (GRID - 1))))];

/** The best patch of `box`, or null when the box is under PATCH_MIN_PX a side on this image. */
export function choosePatch(data: Uint8Array, width: number, height: number, channels: number, box: RegionBox): Patch | null {
  const rect = boxToRect(box, width, height);
  const short = Math.min(rect.width, rect.height);
  if (short < PATCH_MIN_PX) return null;
  const side = Math.min(PATCH_MAX_PX, Math.max(PATCH_MIN_PX, Math.floor(short / PATCH_SHARE)));
  // 0 in the middle, 1 at the furthest place a patch can take on that axis.
  const off = (at: number, from: number, length: number): number => (length === side ? 0 : Math.abs((2 * (at - from)) / (length - side) - 1));
  let best: { score: number; rect: PixelRect; spread: number; clipped: number } | null = null;
  for (const top of starts(rect.top, rect.height, side)) {
    for (const left of starts(rect.left, rect.width, side)) {
      const at = { left, top, width: side, height: side };
      const acc = accumulate(data, width, channels, at);
      const spread = Math.hypot(deviation(acc.r, acc.pixels), deviation(acc.g, acc.pixels), deviation(acc.b, acc.pixels)) / Math.sqrt(3);
      const clipped = ((acc.highTone + acc.low) / acc.pixels) * 100;
      const score = spread + clipped + CENTER_WEIGHT * Math.max(off(left, rect.left, rect.width), off(top, rect.top, rect.height));
      if (!best || score < best.score) best = { score, rect: at, spread, clipped };
    }
  }
  if (!best) return null;
  const b = best.rect;
  return { box: { x: b.left / width, y: b.top / height, w: side / width, h: side / height }, spread: round(best.spread, 1), clipped_pct: round(best.clipped, 1) };
}
