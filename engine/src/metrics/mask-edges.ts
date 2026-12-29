// Does a mask's edge sit on the photo's own edge (issue #400, the edge check)? Where it falls short, a thin rim of the
// subject keeps its old look (a halo); where it goes over, the edit spills onto what lies behind.
//
// Along the line where the mask is at half strength, each place where it goes from strong to weak within a narrow band
// is read across: the photo without the mask has its strongest step in colour somewhere in that band, and up to that
// step the mask should be full, after it nothing. What differs from that, times what the edit does there, is what
// one sees: a rim or a spill counts where it reaches VISIBLE. A soft edge (a gradient, a wide feather) is not checked, nor a
// place where the photo has no clear step or the mask's strength was filled in, not measured (mask-matte.ts).

import sharp from "sharp";
import { boxBlur } from "./box-blur.js";
import type { MaskMatte } from "./mask-matte.js";
import { labPlanes } from "./perceptual.js";
import type { RegionBox } from "./regions.js";
import { round } from "./types.js";

/** An L*a*b* difference one just notices [handle: 2.3, https://en.wikipedia.org/wiki/Color_difference "just noticeable difference"]. */
export const VISIBLE = 2.3;
/**
 * From here on a thin rim or spill counts as one to put right; under it, it is there but faint. A band a few pixels wide shows far
 * less than two areas side by side: Jim saw none at a sky's edge with a rim of 5.2, 3 px wide, and a spill of 7.2, 5 px wide
 * [handle: docs\reports\phase11\MASK-XRAY-400.md "Run 5"]. That one sees it from 10 on is [inference].
 */
export const NOTICEABLE = 10;
/** How far across the mask's edge is read, each way, as a share of the long edge (26 px at 1600). */
const REACH_SHARE = 0.016;
/** The photo's own step must be at least this strong, L*a*b* difference of its two sides, to say where the edge is [inference]. */
const MIN_STEP = 10;
/** Places are judged in squares of this many pixels: the middle value of their edge pixels, so one noisy pixel says nothing. */
const CELL = 16;
/** Edge pixels a square needs to be judged. */
const MIN_CELL = 4;
/** A rim or a spill narrower than this many pixels is the photo's own softness. */
const MIN_WIDTH = 2;
/** Under this share of the checked edge a fault is a stray place, not a finding. */
const MIN_SHARE_PCT = 3;

export type EdgeFault = {
  /** The % of the checked edge that has it. */
  share_pct: number;
  /** How wide it is where it shows, middle value, in pixels of the picture checked. */
  width_px: number;
  /** How strongly it shows there, middle value: an L*a*b* difference. */
  visible: number;
  /** Whether it is strong enough to be seen at a normal look (NOTICEABLE); the other figures are then of those places alone. */
  noticeable: boolean;
  /** The strength that decides whether it shows: so little of the edge is stronger that it would not count by itself. */
  strong: number;
  /** The worst places, at most three. */
  places: RegionBox[];
};
export type EdgeCheck = {
  /** The % of the mask's edge that could be checked: narrow, and on a clear edge of the photo. */
  checked_pct: number;
  /** The % of it that is a soft transition. */
  soft_pct: number;
  /** The subject's rim left untreated; null when there is none to speak of. */
  halo: EdgeFault | null;
  /** The edit reaching over the edge; null when there is none to speak of. */
  spill: EdgeFault | null;
};

type Planes = [Float32Array, Float32Array, Float32Array];
type Reading = { halo: number; haloShown: number; spill: number; spillShown: number };
export type Cell = Reading & { x: number; y: number; n: number };

const middle = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;

async function lab(jpeg: Buffer): Promise<{ width: number; height: number; planes: Planes }> {
  const { data, info } = await sharp(jpeg).rotate().removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const planes = labPlanes(data, info.channels).map((p) => boxBlur(p, info.width, info.height, 1)) as Planes;
  return { width: info.width, height: info.height, planes };
}

/** What each pixel across the edge holds, from the strong side (0) to the weak one (2 * reach). */
type Profile = { alpha: number[]; before: Array<[number, number, number]>; change: number[] };

const distance = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] as number) - (b[0] as number), (a[1] as number) - (b[1] as number), (a[2] as number) - (b[2] as number));
const mean = (rows: Array<[number, number, number]>): [number, number, number] =>
  rows.reduce<[number, number, number]>((s, r) => [s[0] + r[0] / rows.length, s[1] + r[1] / rows.length, s[2] + r[2] / rows.length], [0, 0, 0]);

/** Where the photo steps, as an index between two pixels of the profile; null without a clear step. */
function photoEdge(p: Profile): number | null {
  const last = p.before.length;
  let best = 0;
  let at = -1;
  for (let i = 2; i <= last - 2; i++) {
    const step = distance(mean(p.before.slice(i - 2, i)), mean(p.before.slice(i, i + 2)));
    if (step > best) [best, at] = [step, i];
  }
  if (at < 0) return null;
  const inside = mean(p.before.slice(Math.max(0, at - 6), Math.max(1, at - 1)));
  const outside = mean(p.before.slice(Math.min(last - 1, at + 1), Math.min(last, at + 6)));
  return distance(inside, outside) >= MIN_STEP ? at : null;
}

/** The rim and the spill of one place: how many pixels show, and how strongly the strongest does. */
function read(p: Profile): Reading | null {
  const at = photoEdge(p);
  if (at === null) return null;
  const strong = p.change.flatMap((d, i) => ((p.alpha[i] as number) > 0.8 ? [d / (p.alpha[i] as number)] : []));
  const effect = middle(strong);
  const out: Reading = { halo: 0, haloShown: 0, spill: 0, spillShown: 0 };
  p.alpha.forEach((a, i) => {
    // The pixel on either side of the step holds both sides of the photo.
    if (i === at - 1 || i === at) return;
    const shown = (i < at ? 1 - a : a) * effect;
    if (shown < VISIBLE) return;
    if (i < at) {
      out.halo++;
      out.haloShown = Math.max(out.haloShown, shown);
    } else {
      out.spill++;
      out.spillShown = Math.max(out.spillShown, shown);
    }
  });
  return out;
}

/** The worst squares joined with their neighbours, as boxes of the picture. */
function places(cells: Cell[], key: "haloShown" | "spillShown", width: number, height: number): RegionBox[] {
  const boxes: RegionBox[] = [];
  const left = new Map(cells.map((c) => [`${c.x},${c.y}`, c]));
  const groups: Cell[][] = [];
  for (const c of cells) {
    if (!left.delete(`${c.x},${c.y}`)) continue;
    const group = [c];
    for (const g of group) {
      for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
        const next = left.get(`${g.x + dx},${g.y + dy}`);
        if (next && left.delete(`${next.x},${next.y}`)) group.push(next);
      }
    }
    groups.push(group);
  }
  const weigh = (g: Cell[]): number => g.reduce((s, c) => s + c[key] * c.n, 0);
  for (const g of groups.sort((a, b) => weigh(b) - weigh(a)).slice(0, 3)) {
    const x = Math.min(...g.map((c) => c.x)) * CELL;
    const y = Math.min(...g.map((c) => c.y)) * CELL;
    const right = Math.min(width, (Math.max(...g.map((c) => c.x)) + 1) * CELL);
    const bottom = Math.min(height, (Math.max(...g.map((c) => c.y)) + 1) * CELL);
    boxes.push({ x: round(x / width), y: round(y / height), w: round((right - x) / width), h: round((bottom - y) / height) });
  }
  return boxes;
}

/** The squares strong enough to be seen are judged first, by themselves: many faint ones must not average a strong stretch away. */
export function fault(cells: Cell[], width: "halo" | "spill", shown: "haloShown" | "spillShown", size: { width: number; height: number }): EdgeFault | null {
  const count = (list: Cell[]): number => list.reduce((s, c) => s + c.n, 0);
  const share = (list: Cell[]): number => (count(list) / Math.max(1, count(cells))) * 100;
  const enough = (list: Cell[]): boolean => list.length >= 2 && share(list) >= MIN_SHARE_PCT;
  const all = cells.filter((c) => c[width] >= MIN_WIDTH);
  const strong = all.filter((c) => c[shown] >= NOTICEABLE);
  const noticeable = enough(strong);
  const has = noticeable ? strong : all;
  if (!enough(has)) return null;
  const down = [...has].sort((a, b) => b[shown] - a[shown]);
  const strong_at = (down[down.findIndex((_, i) => enough(down.slice(0, i + 1)))] as Cell)[shown];
  return { share_pct: round(share(has), 1), width_px: middle(has.map((c) => c[width])), visible: round(middle(has.map((c) => c[shown])), 1), noticeable, strong: round(strong_at, 1), places: places(has, shown, size.width, size.height) };
}

/** Compare the mask's edge with the photo's. `without`: the photo with this mask hidden; `now`: as it is. Null when the sizes differ. */
export async function maskEdges(matte: MaskMatte, without: Buffer, now: Buffer): Promise<EdgeCheck | null> {
  const { width, height, alpha, sure } = matte;
  const [a, b] = await Promise.all([lab(without), lab(now)]);
  if ([a, b].some((p) => p.width !== width || p.height !== height)) return null;
  const reach = Math.max(6, Math.round(Math.max(width, height) * REACH_SHARE));
  const smooth = boxBlur(alpha, width, height, 2);
  const at = (x: number, y: number): number => y * width + x;
  const cells = new Map<string, { x: number; y: number; readings: Reading[] }>();
  let edge = 0;
  let soft = 0;
  let checked = 0;
  for (let y = reach; y < height - reach; y++) {
    for (let x = reach; x < width - reach; x++) {
      const i = at(x, y);
      if ((alpha[i] as number) < 0.5) continue;
      if ([i - 1, i + 1, i - width, i + width].every((j) => (alpha[j] as number) >= 0.5)) continue;
      const gx = (smooth[i + 1] as number) - (smooth[i - 1] as number);
      const gy = (smooth[i + width] as number) - (smooth[i - width] as number);
      const g = Math.hypot(gx, gy);
      if (g < 1e-6) continue;
      edge++;
      const p: Profile = { alpha: [], before: [], change: [] };
      let measured = true;
      for (let t = -reach; t <= reach; t++) {
        const j = at(Math.round(x - (gx / g) * t), Math.round(y - (gy / g) * t));
        const old: [number, number, number] = [a.planes[0][j] as number, a.planes[1][j] as number, a.planes[2][j] as number];
        measured &&= sure[j] === 1;
        p.alpha.push(alpha[j] as number);
        p.before.push(old);
        p.change.push(distance(old, [b.planes[0][j] as number, b.planes[1][j] as number, b.planes[2][j] as number]));
      }
      if ((p.alpha[0] as number) < 0.8 || (p.alpha[2 * reach] as number) > 0.2) {
        soft++;
        continue;
      }
      const reading = measured ? read(p) : null;
      if (!reading) continue;
      checked++;
      const key = { x: Math.floor(x / CELL), y: Math.floor(y / CELL) };
      const name = `${key.x},${key.y}`;
      const cell = cells.get(name);
      if (cell) cell.readings.push(reading);
      else cells.set(name, { ...key, readings: [reading] });
    }
  }
  const judged: Cell[] = [...cells.values()].filter((c) => c.readings.length >= MIN_CELL).map((c) => {
    const of = (k: keyof Reading): number => middle(c.readings.map((r) => r[k]));
    return { x: c.x, y: c.y, n: c.readings.length, halo: of("halo"), haloShown: of("haloShown"), spill: of("spill"), spillShown: of("spillShown") };
  });
  const pct = (n: number): number => (edge === 0 ? 0 : round((n / edge) * 100, 1));
  return { checked_pct: pct(checked), soft_pct: pct(soft), halo: fault(judged, "halo", "haloShown", { width, height }), spill: fault(judged, "spill", "spillShown", { width, height }) };
}
