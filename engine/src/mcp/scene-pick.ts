// What lr_segment_scenes says about each scene (GitHub issue #401): the key photo to edit first, whether the light drifts
// through it, and the photos that look unlike the rest. The scenes themselves are cut in scenes.ts.
// The figures are [inference], as there.

import { median, sceneLight, type Frame, type Look, type Scene } from "./scenes.js";

/** Of a scene that goes from its first third to its last by this much, in EV, the light drifts. */
const DRIFT_EV = 1;
/** A photo looks unlike its scene beyond these, and beyond 3 times the scene's own spread. */
const ODD = { lightness: 18, tint: 9 } as const;
const SPREAD = 3 * 1.4826; // a median deviation as a standard deviation
const MIN_FOR_ODD = 5;

const known = (values: ReadonlyArray<number | null | undefined>): number[] => values.filter((v): v is number => v !== null && v !== undefined);
const evOf = (f: Frame): number | null => sceneLight(f.exposure);

export type Drift = { ev: number; first: Frame; last: Frame };
/** Light that goes one way through the whole scene, as at sunset; `ev` below 0: it gets darker. */
export function driftOf(scene: Scene): Drift | null {
  const lit = scene.frames.filter((f) => evOf(f) !== null);
  const third = Math.floor(lit.length / 3);
  if (third < 2) return null;
  const [a, b, c] = [lit.slice(0, third), lit.slice(third, -third), lit.slice(-third)].map((part) => median(known(part.map(evOf)))) as [number, number, number];
  const ev = c - a;
  if (Math.abs(ev) < DRIFT_EV || (b - a) * Math.sign(ev) < 0 || (c - b) * Math.sign(ev) < 0) return null;
  return { ev: Math.round(ev * 10) / 10, first: lit[0] as Frame, last: lit.at(-1) as Frame };
}

export type Odd = { frame: Frame; looks: string[] };
/** Measured on the photos as they look now, so an edited one can stand out by its edit. */
export function oddOnes(scene: Scene): Odd[] {
  const seen = scene.frames.filter((f) => f.look);
  if (seen.length < MIN_FOR_ODD) return [];
  const far = (read: (f: Frame) => number | null | undefined, least: number): ((f: Frame) => number) => {
    const values = known(seen.map(read));
    const mid = median(values);
    if (mid === null) return () => 0;
    const limit = Math.max(least, SPREAD * (median(values.map((v) => Math.abs(v - mid))) as number));
    return (f) => {
      const v = read(f);
      return v === null || v === undefined || Math.abs(v - mid) <= limit ? 0 : Math.sign(v - mid);
    };
  };
  const [L, a, b] = [far((f) => f.look?.L, ODD.lightness), far((f) => f.look?.tint?.a, ODD.tint), far((f) => f.look?.tint?.b, ODD.tint)];
  const word = (sign: number, more: string, less: string): string[] => (sign > 0 ? [more] : sign < 0 ? [less] : []);
  return seen.flatMap((frame) => {
    const looks = [...word(L(frame), "brighter", "darker"), ...word(b(frame), "warmer", "cooler"), ...word(a(frame), "more magenta", "greener")];
    return looks.length > 0 ? [{ frame, looks }] : [];
  });
}

export type Key = { frame: Frame; because: "flagged" | "starred" | "typical" };
/**
 * The user's own choice first: the flagged photos, else the best starred ones. Among those left, the one most
 * like the scene, sharp and without lost tones. One less sharp than half of them is passed over: a blurred photo can be the
 * most typical one (docs\reports\phase11\SCENES-401.md, the session run).
 */
export function keyOf(scene: Scene): Key {
  const kept = scene.frames.filter((f) => f.flag >= 0);
  const open = kept.length > 0 ? kept : scene.frames;
  const flagged = open.filter((f) => f.flag > 0);
  const stars = Math.max(...open.map((f) => f.rating));
  const [among, because] = flagged.length > 0 ? ([flagged, "flagged"] as const) : stars > 0 ? ([open.filter((f) => f.rating === stars), "starred"] as const) : ([open, "typical"] as const);
  const mid = { ev: median(known(scene.frames.map(evOf))), L: median(known(scene.frames.map((f) => f.look?.L))), a: median(known(scene.frames.map((f) => f.look?.tint?.a))), b: median(known(scene.frames.map((f) => f.look?.tint?.b))) };
  const seen = among.filter((f) => f.look);
  const usual = median(seen.map((f) => (f.look as Look).sharpness)) ?? 0;
  const sharp = seen.length > 0 ? seen.filter((f) => (f.look as Look).sharpness >= usual) : among;
  const sharpest = Math.max(...sharp.map((f) => f.look?.sharpness ?? 0));
  const off = (v: number | null | undefined, m: number | null, step: number): number => (v === null || v === undefined || m === null ? 0 : Math.abs(v - m) / step);
  const cost = (f: Frame): number =>
    off(evOf(f), mid.ev, 1) +
    off(f.look?.L, mid.L, 12) +
    Math.hypot(off(f.look?.tint?.a, mid.a, 6), off(f.look?.tint?.b, mid.b, 6)) +
    Math.abs(f.exposure?.bias ?? 0) / 2 + // of a bracket, the metered frame
    (f.look?.clipped ?? 0) / 5 +
    (f.look && sharpest > 0 ? (1 - f.look.sharpness / sharpest) / 2 : 0) +
    (f.copy_name === undefined ? 0 : 0.1);
  let best = sharp[0] as Frame;
  for (const f of sharp) if (cost(f) < cost(best)) best = f;
  return { frame: best, because };
}

/** Up to `n` frames for the scene's row on the sheet, in order: the first, the last, and those evenly between; the key photo always. */
export function rowOf(scene: Scene, key: Frame, n: number): Frame[] {
  const f = scene.frames;
  if (f.length <= n) return [...f];
  const at = Array.from({ length: n }, (_, i) => Math.round((i * (f.length - 1)) / (n - 1)));
  const k = f.indexOf(key);
  if (!at.includes(k)) {
    // It takes the place of the nearest one, the first and last stay.
    const inner = at.slice(1, -1).map((v, i) => ({ i: i + 1, d: Math.abs(v - k) })).sort((x, y) => x.d - y.d)[0];
    if (inner) at[inner.i] = k;
  }
  return [...at].sort((x, y) => x - y).map((i) => f[i] as Frame);
}
