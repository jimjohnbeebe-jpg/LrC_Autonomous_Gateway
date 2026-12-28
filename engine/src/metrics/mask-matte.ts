// The shape of one mask, measured (issue #400, the mask X-ray): how much of its effect each pixel gets, 0 to 1. Lightroom
// gives no picture of a mask, so the shape is read off renders of the same photo: with every mask hidden, with a mask over
// the whole photo moving its exposure by a quarter, half, three quarters and all of a push, and with this mask alone
// moving its area by the whole push. Between the five known levels of a pixel, its level in the last says how much of the
// push it got. The known levels come from a mask's exposure slider too, not the photo's: measured against the photo's
// Exposure, a smooth gradient came out uneven, its strength following the picture under it [reported by the parity lead
// thread from maskxray-check 2026-12-28T15-17-19-657Z, ramp.jpg, Lightroom 16.1; inference: the two sliders act differently].
//
// Each half of the push has its own curve through its three levels, g(s) = s (1 - m) / (s (1 - 2m) + m), s the share of the pixel's change in that
// half and m that share at its middle: it runs through (0, 0), (m, 1/2) and (1, 1) and only rises.
//
// A pixel that hardly moves (black, or blown out) says nothing. One that reaches black before the whole push says only that
// the mask is at least so strong there: noise of one level then reads as anything up to full, which showed as white patches
// in the soft zone over a dark red place [reported by the parity lead thread from maskxray-check 2026-12-28T16-16-16-116Z;
// the cause is an inference from tests\mask-matte.test.ts, where a black point does the same]. So each pixel has a lowest and
// a highest strength its level allows. Where they lie apart it takes the average of the measured pixels around it, kept
// between the two; `sure` is 0 there and `unsure_pct` counts them.

import sharp from "sharp";
import { boxBlur } from "./box-blur.js";
import type { RegionBox } from "./regions.js";
import { LUMA_WEIGHTS } from "./sharpness.js";
import { round } from "./types.js";

/** The renders, all JPEGs of one size: every mask hidden; the push on the whole photo at a quarter, half, three quarters and all; and the mask alone with all of it. */
export type MatteRenders = { off: Buffer; whole: readonly [Buffer, Buffer, Buffer, Buffer]; masked: Buffer };
export type MaskMatte = {
  width: number;
  height: number;
  /** Each pixel's share of the mask's effect, 0-1. */
  alpha: Float32Array;
  /** 1 where the strength was measured, 0 where it was filled in from around it. */
  sure: Uint8Array;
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
/** 8-bit levels the averaged picture may be off by [inference]. */
const NOISE = 1;
/** A pixel is measured when the strengths its level allows, NOISE either way, lie no further apart than this [inference]. */
const MAX_SPREAD = 0.25;
const REACHED = 0.05;
const FULL = 0.95;
/** Under this share of the picture the mask counts as empty: stray pixels, not a shape [inference]. */
const EMPTY_PCT = 0.02;
/** The share of the covered pixels left out at each side of `box`, so that a few stray ones do not stretch it. */
const BOX_TRIM = 0.002;

type Plane = { width: number; height: number; plane: Float32Array };
async function luma(jpeg: Buffer): Promise<Plane> {
  const { data, info } = await sharp(jpeg).rotate().removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const plane = new Float32Array(info.width * info.height);
  for (let i = 0, p = 0; p < plane.length; i += info.channels, p++) {
    plane[p] = LUMA_WEIGHTS.r * (data[i] as number) + LUMA_WEIGHTS.g * (data[i + 1] as number) + LUMA_WEIGHTS.b * (data[i + 2] as number);
  }
  return { width: info.width, height: info.height, plane: boxBlur(plane, info.width, info.height, 1) };
}

type Range = { lowest: Float32Array; highest: Float32Array };
/** Fill the pixels with weight 0 from the measured ones around them, in ever wider boxes, within what each one's own level allows. */
function fill(alpha: Float32Array, weight: Float32Array, range: Range, width: number, height: number): void {
  let missing = weight.reduce((n, w) => n + (w === 0 ? 1 : 0), 0);
  if (missing === weight.length) return void alpha.set(range.lowest);
  const weighted = alpha.map((a, i) => a * (weight[i] as number));
  const done = weight.map((w) => (w > 0 ? 1 : 0));
  for (let r = 2; missing > 0; r *= 2) {
    const sum = boxBlur(weighted, width, height, r);
    const total = boxBlur(weight, width, height, r);
    for (let i = 0; i < alpha.length; i++) {
      if (done[i] === 1 || ((total[i] as number) < 0.02 && r < Math.max(width, height))) continue;
      const around = (total[i] as number) > 1e-6 ? (sum[i] as number) / (total[i] as number) : 0;
      alpha[i] = Math.min(range.highest[i] as number, Math.max(range.lowest[i] as number, around));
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

/** The share of the push at which a pixel has level `v`, from its `known` levels at 0, 1/4, 1/2, 3/4 and 1 (header). */
function shareAt(v: number, known: readonly number[]): number {
  const [v0, v1, v2, v3, v4] = known as [number, number, number, number, number];
  const upper = (v - v2) * (v4 - v0) > 0;
  const [from, mid, to] = upper ? [v2, v3, v4] : [v0, v1, v2];
  const range = to - from;
  if (Math.abs(range) < 1e-3) return upper ? 1 : 0.5;
  const m = Math.min(0.95, Math.max(0.05, (mid - from) / range));
  const s = Math.min(1, Math.max(0, (v - from) / range));
  return ((s * (1 - m)) / (s * (1 - 2 * m) + m) + (upper ? 1 : 0)) / 2;
}

/** The mask's shape. Null when the renders are not of one size. */
export async function maskMatte(renders: MatteRenders): Promise<MaskMatte | null> {
  const [off, masked, ...whole] = (await Promise.all([renders.off, renders.masked, ...renders.whole].map(luma))) as [Plane, Plane, ...Plane[]];
  const { width, height } = off;
  if ([masked, ...whole].some((p) => p.width !== width || p.height !== height)) return null;
  const alpha = new Float32Array(width * height);
  const weight = new Float32Array(width * height);
  const sure = new Uint8Array(width * height);
  const allowed: Range = { lowest: new Float32Array(width * height), highest: new Float32Array(width * height).fill(1) };
  let unsure = 0;
  for (let i = 0; i < alpha.length; i++) {
    const known = [off, ...whole].map((p) => p.plane[i] as number);
    const range = (known[4] as number) - (known[0] as number);
    if (Math.abs(range) < MIN_RANGE) {
      unsure++;
      continue;
    }
    // More push never turns the change round; what looks so is noise, or a color at the edge of what a JPEG holds.
    for (let k = 1; k < known.length; k++) known[k] = range < 0 ? Math.min(known[k] as number, known[k - 1] as number) : Math.max(known[k] as number, known[k - 1] as number);
    const v = masked.plane[i] as number;
    const less = shareAt(v - Math.sign(range) * NOISE, known);
    const more = shareAt(v + Math.sign(range) * NOISE, known);
    if (more - less > MAX_SPREAD) {
      [allowed.lowest[i], allowed.highest[i]] = [less, more];
      unsure++;
      continue;
    }
    alpha[i] = shareAt(v, known);
    weight[i] = Math.abs(range);
    sure[i] = 1;
  }
  if (unsure > 0) fill(alpha, weight, allowed, width, height);
  return { width, height, alpha, sure, ...measure(alpha, width, height), unsure_pct: round((unsure / alpha.length) * 100, 1) };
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
