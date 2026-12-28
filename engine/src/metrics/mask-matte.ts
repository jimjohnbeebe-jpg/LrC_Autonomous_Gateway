// The shape of one mask, measured (issue #400, the mask X-ray): how much of its effect each pixel gets, 0 to 1. Lightroom
// gives no picture of a mask, so the shape is read off renders of the same photo with every mask hidden and the whole
// photo's exposure moved by nothing, half and all of a push, and one with this mask alone moving its area by the whole
// push. Between the three known levels of a pixel, its level in the fourth says how much of the push it got.
//
// The curve through the three levels is g(s) = s (1 - m) / (s (1 - 2m) + m), s the share of the pixel's whole change and
// m that share at half the push: it runs through (0, 0), (m, 1/2) and (1, 1) and only rises. On sRGB levels, where an
// exposure of -4 EV leaves 2^(-4 / 2.4) of a level, it is within 0.01 of the true share [inference: at a quarter of the
// push s = 0.366, m = 0.640, g = 0.245].
//
// A pixel that hardly moves (black, or blown out) says nothing; it takes the average of the pixels around it that do,
// and `unsure_pct` counts them.

import sharp from "sharp";
import { boxBlur } from "./box-blur.js";
import type { RegionBox } from "./regions.js";
import { LUMA_WEIGHTS } from "./sharpness.js";
import { round } from "./types.js";

/** The renders, all JPEGs of one size: every mask hidden with the push at 0, half and all; and the mask alone with all of it. */
export type MatteRenders = { off: Buffer; half: Buffer; full: Buffer; masked: Buffer };
export type MaskMatte = {
  width: number;
  height: number;
  /** Each pixel's share of the mask's effect, 0-1. */
  alpha: Float32Array;
  /** The % of the picture the mask reaches (over 5 %), where it is at full strength (95 % and up), and where it is in between. */
  covered_pct: number;
  full_pct: number;
  soft_pct: number;
  /** Where it reaches, or null when the mask is empty. */
  box: RegionBox | null;
  /** The % of the picture too dark or too bright to measure, filled in from around it. */
  unsure_pct: number;
};

/** 8-bit levels a pixel must move by between no push and all of it to be measured [inference: several times the JPEG noise left after the averaging]. */
const MIN_RANGE = 12;
const REACHED = 0.05;
const FULL = 0.95;
/** Under this share of the picture the mask counts as empty: stray pixels, not a shape [inference]. */
const EMPTY_PCT = 0.02;
/** The share of the covered pixels left out at each side of `box`, so that a few stray ones do not stretch it. */
const BOX_TRIM = 0.002;

async function luma(jpeg: Buffer): Promise<{ width: number; height: number; plane: Float32Array }> {
  const { data, info } = await sharp(jpeg).rotate().removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const plane = new Float32Array(info.width * info.height);
  for (let i = 0, p = 0; p < plane.length; i += info.channels, p++) {
    plane[p] = LUMA_WEIGHTS.r * (data[i] as number) + LUMA_WEIGHTS.g * (data[i + 1] as number) + LUMA_WEIGHTS.b * (data[i + 2] as number);
  }
  return { width: info.width, height: info.height, plane: boxBlur(plane, info.width, info.height, 1) };
}

/** Fill the pixels with weight 0 from the measured ones around them, in ever wider boxes. */
function fill(alpha: Float32Array, weight: Float32Array, width: number, height: number): void {
  let missing = weight.reduce((n, w) => n + (w === 0 ? 1 : 0), 0);
  if (missing === weight.length) return void alpha.fill(0);
  const weighted = alpha.map((a, i) => a * (weight[i] as number));
  const done = weight.map((w) => (w > 0 ? 1 : 0));
  for (let r = 2; missing > 0; r *= 2) {
    const sum = boxBlur(weighted, width, height, r);
    const total = boxBlur(weight, width, height, r);
    for (let i = 0; i < alpha.length; i++) {
      if (done[i] === 1 || ((total[i] as number) < 0.02 && r < Math.max(width, height))) continue;
      alpha[i] = (total[i] as number) > 1e-6 ? Math.min(1, Math.max(0, (sum[i] as number) / (total[i] as number))) : 0;
      done[i] = 1;
      missing--;
    }
  }
}

/** First and last index holding the middle of `counts`, BOX_TRIM of `total` left out at each side. */
function span(counts: Uint32Array, total: number): [number, number] {
  const cut = total * BOX_TRIM;
  let from = 0;
  let to = counts.length - 1;
  for (let sum = counts[0] as number; sum <= cut && from < to; ) sum += counts[++from] as number;
  for (let sum = counts[to] as number; sum <= cut && to > from; ) sum += counts[--to] as number;
  return [from, to];
}

/** The mask's shape. Null when the renders are not of one size. */
export async function maskMatte(renders: MatteRenders): Promise<MaskMatte | null> {
  const [off, half, full, masked] = await Promise.all([renders.off, renders.half, renders.full, renders.masked].map(luma)) as [Awaited<ReturnType<typeof luma>>, Awaited<ReturnType<typeof luma>>, Awaited<ReturnType<typeof luma>>, Awaited<ReturnType<typeof luma>>];
  const { width, height } = off;
  if ([half, full, masked].some((p) => p.width !== width || p.height !== height)) return null;
  const alpha = new Float32Array(width * height);
  const weight = new Float32Array(width * height);
  let unsure = 0;
  for (let i = 0; i < alpha.length; i++) {
    const v0 = off.plane[i] as number;
    const range = (full.plane[i] as number) - v0;
    if (Math.abs(range) < MIN_RANGE) {
      unsure++;
      continue;
    }
    const m = Math.min(0.95, Math.max(0.05, ((half.plane[i] as number) - v0) / range));
    const s = Math.min(1, Math.max(0, ((masked.plane[i] as number) - v0) / range));
    alpha[i] = (s * (1 - m)) / (s * (1 - 2 * m) + m);
    weight[i] = Math.abs(range);
  }
  if (unsure > 0) fill(alpha, weight, width, height);
  return { width, height, alpha, ...measure(alpha, width, height), unsure_pct: round((unsure / alpha.length) * 100, 1) };
}

function measure(alpha: Float32Array, width: number, height: number): Pick<MaskMatte, "covered_pct" | "full_pct" | "soft_pct" | "box"> {
  const columns = new Uint32Array(width);
  const rows = new Uint32Array(height);
  let covered = 0;
  let full = 0;
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i] as number;
    if (a < REACHED) continue;
    covered++;
    if (a >= FULL) full++;
    columns[i % width]! += 1;
    rows[Math.floor(i / width)]! += 1;
  }
  const pct = (n: number): number => round((n / alpha.length) * 100, 2);
  if (pct(covered) < EMPTY_PCT) return { covered_pct: 0, full_pct: 0, soft_pct: 0, box: null };
  const [left, right] = span(columns, covered);
  const [top, bottom] = span(rows, covered);
  return {
    covered_pct: pct(covered),
    full_pct: pct(full),
    soft_pct: pct(covered - full),
    box: { x: round(left / width), y: round(top / height), w: round((right + 1 - left) / width), h: round((bottom + 1 - top) / height) },
  };
}
