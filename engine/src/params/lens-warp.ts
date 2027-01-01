// Where Lightroom shows a mask drawn at a place, on a photo with a lens correction. Mask geometry is stored in the photo as
// it is before that correction, so with the lens profile on a brush, an oval and a gradient land away from the place asked
// for: up to 1.9 % of the picture on a Z8 raw, outward from the middle and less again in the corners, and nowhere with the
// profile off [handle: docs\reports\phase11\RESET-BRUSH.md "Observed"]. Neither the SDK nor the settings give the profile's
// numbers, so they are measured (session\lens-check.ts) and fitted here: shown = drawn * (1 + a + b r² + c r⁴) about the
// photo's middle, r in half diagonals, the usual model of a lens' distortion with a scale [inference: that Lightroom's
// corrections, which it does not document, follow it; a photo they do not is refused by its residual].

import type { SdkSettings } from "./map.js";

type Point = { x: number; y: number };
export type LensWarp = { a: number; b: number; c: number; /** the stored photo's width / height */ aspect: number };
export type Pair = { drawn: Point; shown: Point };
export type Fit = { warp: LensWarp; /** the farthest pair kept from the model, in 0-1 of the long side */ worst: number; kept: number };

/** Past this the model is not followed further out, so a mask far outside the photo is not thrown about [inference]. */
const R2_MAX = 1.3;
/** A pair farther off than this (0-1 of the long side) may be a dab misread; at least this share of them is kept [inference: the figures]. */
const OUTLIER = { off: 0.0015, keep: 0.7 } as const;

const half = (aspect: number): number => Math.hypot(aspect, 1) / 2;
const toLens = (p: Point, k: number): Point => ({ x: ((p.x - 0.5) * k) / half(k), y: (p.y - 0.5) / half(k) });
const fromLens = (q: Point, k: number): Point => ({ x: 0.5 + (q.x * half(k)) / k, y: 0.5 + q.y * half(k) });
const gain = (w: LensWarp, q: Point): number => {
  const r2 = Math.min(R2_MAX, q.x * q.x + q.y * q.y);
  return 1 + w.a + w.b * r2 + w.c * r2 * r2;
};

/** Where a place of the mask table shows, both in 0-1 of the uncropped photo. */
export function shownAt(w: LensWarp, drawn: Point): Point {
  const q = toLens(drawn, w.aspect);
  const g = gain(w, q);
  return fromLens({ x: q.x * g, y: q.y * g }, w.aspect);
}

/** Where to draw so that it shows at `shown`: shownAt turned round, by repeated correction. */
export function drawnFor(w: LensWarp, shown: Point): Point {
  const want = toLens(shown, w.aspect);
  let q = want;
  for (let i = 0; i < 20; i++) {
    const g = gain(w, q);
    q = { x: want.x / g, y: want.y / g };
  }
  return fromLens(q, w.aspect);
}

/** Least squares for a, b and c: three normal equations, solved by elimination; a trace of damping keeps a narrow range of r solvable. */
function solve(pairs: readonly Pair[], aspect: number): LensWarp {
  const m = [0, 1, 2].map(() => [0, 0, 0, 0]);
  for (const { drawn, shown } of pairs) {
    const [d, s] = [toLens(drawn, aspect), toLens(shown, aspect)];
    const r2 = d.x * d.x + d.y * d.y;
    for (const [at, off] of [[d.x, s.x - d.x], [d.y, s.y - d.y]] as const) {
      const row = [at, at * r2, at * r2 * r2];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) (m[i] as number[])[j]! += (row[i] as number) * (j < 3 ? (row[j] as number) : off);
    }
  }
  for (let i = 0; i < 3; i++) (m[i] as number[])[i]! += 1e-6;
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) {
    if (k === i) continue;
    const f = m[k]![i]! / m[i]![i]!;
    for (let j = i; j < 4; j++) m[k]![j]! -= f * m[i]![j]!;
  }
  const [a, b, c] = [0, 1, 2].map((i) => m[i]![3]! / m[i]![i]!) as [number, number, number];
  return { a, b, c, aspect };
}

const miss = (w: LensWarp, p: Pair): number => {
  const q = shownAt(w, p.drawn);
  const long = Math.max(w.aspect, 1);
  return Math.hypot((q.x - p.shown.x) * w.aspect, q.y - p.shown.y) / long;
};

/** The warp that fits the pairs best; dabs misread are left out one by one, the farthest first, while a pair is too far off and enough are left. */
export function fitWarp(pairs: readonly Pair[], aspect: number): Fit {
  let kept = [...pairs];
  for (;;) {
    const warp = solve(kept, aspect);
    const off = kept.map((p) => miss(warp, p));
    const worst = Math.max(0, ...off);
    if (worst <= OUTLIER.off || kept.length - 1 < pairs.length * OUTLIER.keep) return { warp, worst, kept: kept.length };
    kept = kept.filter((_, n) => n !== off.indexOf(worst));
  }
}

/** The keys of a lens correction that bends the picture. */
const PROFILE = "LensProfileEnable";
const MANUAL = "LensManualDistortionAmount";
export const lensBends = (sdk: SdkSettings): boolean => sdk[PROFILE] === 1 || (typeof sdk[MANUAL] === "number" && sdk[MANUAL] !== 0);

/** Every setting that can change how the picture is bent, as one text: a measured warp holds while it stays the same. */
export const lensState = (sdk: SdkSettings): string =>
  JSON.stringify(Object.entries(sdk).filter(([k]) => /^(Lens(Profile|Manual)|EnableLens|Perspective|Upright)/.test(k)).sort(([x], [y]) => (x < y ? -1 : 1)));
