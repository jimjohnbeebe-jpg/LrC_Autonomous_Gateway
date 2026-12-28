// What changed between two renders of one photo, pixel by pixel (issue #400, first slice): where a mask pass took
// effect. It shows a change, never a mask: a moved mask marks its old and its new place, and the faint outer part of
// a feather stays under the threshold.
//
// Both renders are JPEGs, so a change also moves the noise of the blocks around it. The two are therefore compared
// as signed L*a*b* differences averaged over a small box, in which noise mostly cancels and a real change does not
// [handle: tests\change-map.test.ts, a noisy picture at quality 75].

import sharp from "sharp";
import { labPlanes } from "./perceptual.js";
import type { RegionBox } from "./regions.js";
import { round } from "./types.js";

/** The averaged L*a*b* distance from which a pixel counts as changed: ours, above the JPEG noise of the tests [inference]. */
export const CHANGE_THRESHOLD = 0.8;
/** The averaging box's half side, as a share of the long edge (3 px at 1600). */
const RADIUS_SHARE = 1 / 500;
/** The share of the changed pixels left out at each side of `box`, so that a few stray ones do not stretch it. */
const BOX_TRIM = 0.005;

export type ChangeMap = {
  width: number;
  height: number;
  /** The averaged L*a*b* distance of every pixel. */
  distance: Float32Array;
  /** The % of the picture's pixels at or over CHANGE_THRESHOLD. */
  changed_pct: number;
  /** Where they are, or null when there are none. */
  box: RegionBox | null;
  /** The distance 95 % of the changed pixels stay under: how strong the change is where it is strong. */
  strength: number;
};

const read = (jpeg: Buffer) => sharp(jpeg).rotate().removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });

/** The mean over a (2r + 1)-wide box along one axis; at an edge, over the part of the box inside the picture. */
function blurLines(src: Float32Array, lines: number, length: number, lineStep: number, step: number, r: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < Math.min(r, length); i++, n++) sum += src[base + i * step] as number;
    for (let i = 0; i < length; i++) {
      if (i + r < length) { sum += src[base + (i + r) * step] as number; n++; }
      if (i - r - 1 >= 0) { sum -= src[base + (i - r - 1) * step] as number; n--; }
      out[base + i * step] = sum / n;
    }
  }
  return out;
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

/** Compare two renders. Null when their sizes differ: a crop between them moved every pixel. */
export async function changeMap(before: Buffer, after: Buffer): Promise<ChangeMap | null> {
  const [a, b] = await Promise.all([read(before), read(after)]);
  const { width, height } = b.info;
  if (a.info.width !== width || a.info.height !== height) return null;
  const from = labPlanes(a.data, a.info.channels);
  const to = labPlanes(b.data, b.info.channels);
  const radius = Math.max(1, Math.round(Math.max(width, height) * RADIUS_SHARE));
  const distance = new Float32Array(width * height);
  to.forEach((plane, c) => {
    const old = from[c] as Float32Array;
    for (let i = 0; i < plane.length; i++) plane[i] = (plane[i] as number) - (old[i] as number);
    const mean = blurLines(blurLines(plane, height, width, width, 1, radius), width, height, 1, width, radius);
    for (let i = 0; i < mean.length; i++) distance[i] = (distance[i] as number) + (mean[i] as number) ** 2;
  });
  const columns = new Uint32Array(width);
  const rows = new Uint32Array(height);
  const changed: number[] = [];
  for (let i = 0; i < distance.length; i++) {
    const d = Math.sqrt(distance[i] as number);
    distance[i] = d;
    if (d < CHANGE_THRESHOLD) continue;
    changed.push(d);
    columns[i % width]! += 1;
    rows[Math.floor(i / width)]! += 1;
  }
  if (changed.length === 0) return { width, height, distance, changed_pct: 0, box: null, strength: 0 };
  const [left, right] = span(columns, changed.length);
  const [top, bottom] = span(rows, changed.length);
  const sorted = Float32Array.from(changed).sort();
  return {
    width,
    height,
    distance,
    changed_pct: round((changed.length / distance.length) * 100, 2),
    box: { x: round(left / width), y: round(top / height), w: round((right + 1 - left) / width), h: round((bottom + 1 - top) / height) },
    strength: round(sorted[Math.floor((sorted.length - 1) * 0.95)] as number, 1),
  };
}
