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
/**
 * Lone marks away from the change come from Lightroom's own rendering: on 16.1 a few beside an oval mask at +1 EV
 * stretched its box by 4 % of the width [reported by the check run of 2026-12-28, changemap-check result.json]. A
 * patch of changed pixels shorter than this share of the long edge both ways (40 px at 1600) is left out, unless there
 * is nothing else; a fine line is longer than that one way.
 */
const LONE = 1 / 40;
/** The share of the changed pixels left out at each side of `box`, so that a few stray ones do not stretch it. */
const BOX_TRIM = 0.005;

export type ChangeMap = {
  width: number;
  height: number;
  /** The averaged L*a*b* distance of every pixel, 0 for a lone mark (LONE) unless those are kept. */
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

/** The changed pixels that lie in patches at least `reach` long one way, touching ones joined; the others' distance is set to 0. All of them when no patch is that long. */
function patches(distance: Float32Array, width: number, height: number, reach: number): number[] {
  const seen = new Uint8Array(distance.length);
  const kept: number[] = [];
  const lone: number[] = [];
  for (let start = 0; start < distance.length; start++) {
    if (seen[start] === 1 || (distance[start] as number) < CHANGE_THRESHOLD) continue;
    const patch = [start];
    seen[start] = 1;
    let [left, right, top, bottom] = [width, 0, height, 0];
    for (let k = 0; k < patch.length; k++) {
      const i = patch[k] as number;
      const x = i % width;
      const y = Math.floor(i / width);
      [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= distance.length || seen[j] === 1 || (distance[j] as number) < CHANGE_THRESHOLD) continue;
        seen[j] = 1;
        patch.push(j);
      }
    }
    const list = Math.max(right - left, bottom - top) + 1 >= reach ? kept : lone;
    for (const i of patch) list.push(i);
  }
  if (kept.length === 0) return lone;
  for (const i of lone) distance[i] = 0;
  return kept;
}

/**
 * Compare two renders. Null when their sizes differ: a crop between them moved every pixel. `keepLone` leaves the lone
 * marks in (LONE), for a proof that may hide nothing (issue #373): a small change can be a small person.
 */
export async function changeMap(before: Buffer, after: Buffer, { keepLone = false }: { keepLone?: boolean } = {}): Promise<ChangeMap | null> {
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
  for (let i = 0; i < distance.length; i++) distance[i] = Math.sqrt(distance[i] as number);
  const at = patches(distance, width, height, keepLone ? 0 : Math.max(width, height) * LONE);
  if (at.length === 0) return { width, height, distance, changed_pct: 0, box: null, strength: 0 };
  const changed = at.map((i) => distance[i] as number);
  const columns = new Uint32Array(width);
  const rows = new Uint32Array(height);
  for (const i of at) {
    columns[i % width]! += 1;
    rows[Math.floor(i / width)]! += 1;
  }
  const [left, right] = span(columns, at.length);
  const [top, bottom] = span(rows, at.length);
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
