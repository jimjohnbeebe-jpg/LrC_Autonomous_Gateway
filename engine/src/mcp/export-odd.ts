// Which exported files stand out from their scene, and what would bring them back (GitHub issue #401, the check of exported
// files): pure functions over what metrics\delivered.ts measured. Our own method; nothing of it is taken from the project the
// issue names (AGPL).
//   Each file is held against the median of its scene. It is odd when it is further off than LEAST, which one would see, and
//   further than 3 times the scene's own spread (its median deviation), so an uneven scene does not list half its photos.
//   In a scene whose light goes one way (a sunset), the median is that of the photos around it in time.
// Every figure is [inference], to be judged on a real shoot (docs\reports\phase11\EXPORTS-401.md).

import { evBetween, whiteBetween, type Delivered } from "../metrics/index.js";
import type { CanonicalSettings } from "../params/index.js";
import { driftOf } from "./scene-pick.js";
import { median, type Frame, type Scene } from "./scenes.js";

export const BADGES = ["EXP+", "EXP-", "CLIP", "SHAD", "WB-WARM", "WB-COOL", "WB-GRN", "WB-MAG"] as const;
export type Badge = (typeof BADGES)[number];
/** L*, a* and b*, and % of the pixels. Half a stop is about 8 L* at a mid gray. */
const LEAST = { L: 8, a: 4, b: 4, blown: 1, crushed: 3 } as const;
type Key = keyof typeof LEAST;
const SPREAD = 3 * 1.4826; // a median deviation as a standard deviation
/** Fewer files in a scene than this have no middle to hold one against. */
export const MIN_IN_SCENE = 5;
/** In a scene that drifts: this many files on each side. */
const AROUND = 5;

export type Measured = { frame: Frame; m: Delivered };
export type Middle = { L: number; blown: number; crushed: number; tint: { a: number; b: number } | null };
export type OddFile = Measured & {
  scene: number;
  badges: Badge[];
  /** How many times over the limit, at its worst. */
  by: number;
  middle: Middle;
  /** The file of the scene closest to the middle, to look at beside it. */
  like: Measured;
};

const read: Readonly<Record<Key, (m: Delivered) => number | null>> = { L: (m) => m.L, a: (m) => m.tint?.a ?? null, b: (m) => m.tint?.b ?? null, blown: (m) => m.blown, crushed: (m) => m.crushed };
const values = (list: readonly Measured[], key: Key): number[] => list.map((x) => read[key](x.m)).filter((v) => v !== null);
const WORDS: Readonly<Record<Key, readonly [more: Badge, less: Badge | null]>> = { L: ["EXP+", "EXP-"], b: ["WB-WARM", "WB-COOL"], a: ["WB-MAG", "WB-GRN"], blown: ["CLIP", null], crushed: ["SHAD", null] };

function middleOf(list: readonly Measured[]): Middle {
  const at = (key: Key): number | null => median(values(list, key));
  const [a, b] = [at("a"), at("b")];
  return { L: at("L") as number, blown: at("blown") as number, crushed: at("crushed") as number, tint: a === null || b === null ? null : { a, b } };
}
const inMiddle = (mid: Middle, key: Key): number | null => (key === "a" || key === "b" ? (mid.tint?.[key] ?? null) : mid[key]);

/** How far a file is from the middle, in visible steps. */
const distance = (x: Measured, mid: Middle): number =>
  (Object.keys(LEAST) as Key[]).reduce((sum, key) => {
    const [v, m] = [read[key](x.m), inMiddle(mid, key)];
    return sum + (v === null || m === null ? 0 : Math.abs(v - m) / LEAST[key]);
  }, 0);

/** The odd files of scene number `n`; `files` in capture order. */
export function oddFiles(scene: Scene, n: number, files: readonly Measured[]): OddFile[] {
  if (files.length < MIN_IN_SCENE) return [];
  const drifts = driftOf(scene) !== null;
  const whole = middleOf(files);
  const middles = files.map((_, i) => {
    if (!drifts) return whole;
    const from = Math.max(0, Math.min(i - AROUND, files.length - 2 * AROUND - 1));
    return middleOf(files.slice(from, from + 2 * AROUND + 1));
  });
  const limit = (key: Key): number => {
    const off = files.flatMap((x, i) => {
      const [v, mid] = [read[key](x.m), inMiddle(middles[i] as Middle, key)];
      return v === null || mid === null ? [] : [Math.abs(v - mid)];
    });
    return Math.max(LEAST[key], SPREAD * (median(off) ?? 0));
  };
  const limits = Object.fromEntries((Object.keys(LEAST) as Key[]).map((k) => [k, limit(k)])) as Record<Key, number>;
  return files.flatMap((x, i): OddFile[] => {
    const middle = middles[i] as Middle;
    const over = (Object.keys(LEAST) as Key[]).flatMap((key) => {
      const [v, mid] = [read[key](x.m), inMiddle(middle, key)];
      if (v === null || mid === null || Math.abs(v - mid) <= limits[key]) return [];
      const badge = WORDS[key][v > mid ? 0 : 1];
      return badge ? [{ badge, by: Math.abs(v - mid) / limits[key] }] : [];
    });
    if (over.length === 0) return [];
    const badges = BADGES.filter((b) => over.some((o) => o.badge === b));
    const like = files.reduce((best, y) => (y !== x && (best === x || distance(y, middle) < distance(best, middle)) ? y : best), x);
    return [{ ...x, scene: n, badges, by: Math.max(...over.map((o) => o.by)), middle, like }];
  });
}

/** No proposal goes further than this in one go: past it, the estimate is worth little. */
const MOST = { ev: 2, mired: 60, tint: 40 } as const;
/** For blown or crushed tones in a photo that is as bright as the others. */
const TONE_STEP = 30;
/** A raw just imported has none [handle: docs\reports\phase11\DEVELOP-309.md "Run 1"]. */
export const NO_KELVIN = "white balance (Lightroom reports no temperature for this photo yet, as for one just imported: set it in Develop by eye)";
const within = (v: number, most: number): number => Math.max(-most, Math.min(most, v));

/**
 * The settings, by canonical name, that would bring the photo to the middle of its scene, from the settings it has `now`; `not` names
 * what has to be done by hand. `raw`: a raw photo, whose white balance is in kelvin.
 */
export function correction(odd: Pick<OddFile, "m" | "badges" | "middle">, now: CanonicalSettings, raw: boolean): { settings: CanonicalSettings; not: string[] } {
  const settings: CanonicalSettings = {};
  const not: string[] = [];
  const has = (...any: Badge[]): boolean => any.some((b) => odd.badges.includes(b));
  const number = (name: string): number | null => (typeof now[name] === "number" ? now[name] : null);
  const move = (name: string, by: number, least: number, most: number, step: number): void => {
    const v = number(name);
    if (v === null) return void not.push(name);
    const to = Math.min(most, Math.max(least, Math.round((v + by) / step) * step));
    if (Math.abs(to - v) >= step / 2) settings[name] = Math.round(to * 100) / 100;
    else not.push(name); // at its end already
  };
  if (has("EXP+", "EXP-")) move("exposure", within(evBetween(odd.m.L, odd.middle.L), MOST.ev), -5, 5, 0.05);
  if (has("CLIP") && !has("EXP+")) move("highlights", -TONE_STEP, -100, 100, 1);
  if (has("SHAD") && !has("EXP-")) move("shadows", TONE_STEP, -100, 100, 1);
  if (has("WB-WARM", "WB-COOL", "WB-GRN", "WB-MAG") && odd.m.tint && odd.middle.tint) {
    const [kelvin, tint] = [number("temperature"), number("tint")];
    if (!raw) not.push("white balance");
    else if (kelvin === null || tint === null) not.push(NO_KELVIN);
    else {
      const by = whiteBetween(odd.m.tint, odd.middle.tint);
      const to = 1e6 / Math.max(20, 1e6 / kelvin + within(by.mired, MOST.mired));
      settings["temperature"] = Math.min(50000, Math.max(2000, Math.round(to / 50) * 50));
      settings["tint"] = Math.min(150, Math.max(-150, Math.round(tint + within(by.tint, MOST.tint))));
    }
  }
  return { settings, not };
}
