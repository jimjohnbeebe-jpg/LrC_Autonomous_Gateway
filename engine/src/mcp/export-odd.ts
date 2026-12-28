// Which exported files stand out from their scene, and what would bring them back (GitHub issue #401, the check of exported
// files): pure functions over what metrics\delivered.ts measured. Our own method; nothing of it is taken from the project the
// issue names (AGPL).
//   Each file is held against the median of its scene. It is odd when it is further off than LEAST, which one would see, and
//   further than 3 times the scene's own spread (its median deviation), so an uneven scene does not list half its photos.
//   In a scene whose light goes one way (a sunset), the median is that of the photos around it in time.
// The limits are [inference], to be judged on a real shoot (docs\reports\phase11\EXPORTS-401.md).

import { evFor, middleStep, shared, type Delivered } from "../metrics/index.js";
import type { CanonicalSettings } from "../params/index.js";
import { driftOf } from "./scene-pick.js";
import { median, type Frame, type Scene } from "./scenes.js";

export const BADGES = ["EXP+", "EXP-", "CLIP", "SHAD", "WB-WARM", "WB-COOL", "WB-GRN", "WB-MAG"] as const;
export type Badge = (typeof BADGES)[number];
/** L*, mired, Tint, and % of the pixels. Half a stop is about 8 L* in the midtones. */
const LEAST = { L: 8, warm: 12, green: 12, blown: 1, crushed: 3 } as const;
type Key = keyof typeof LEAST;
const SPREAD = 3 * 1.4826; // a median deviation as a standard deviation
/** Fewer files in a scene than this have no middle to hold one against. */
export const MIN_IN_SCENE = 5;
/** In a scene that drifts: this many files on each side. */
const AROUND = 5;

export type Measured = { frame: Frame; m: Delivered };
export type Middle = { L: number; blown: number; crushed: number; white: Delivered["white"] };
export type OddFile = Measured & {
  scene: number;
  badges: Badge[];
  /** How many times over the limit, at its worst. */
  by: number;
  middle: Middle;
  /** The file of the scene closest to the middle, to look at beside it. */
  like: Measured;
};

/** How far a file is from the middle; the colours by what all its levels share, so that a red dress is no warm light. Null: not known. */
function offBy(key: Key, m: Delivered, mid: Middle): number | null {
  if (key === "warm" || key === "green") return m.white && mid.white ? shared(mid.white[key], m.white[key]) : null;
  return m[key] - mid[key];
}
const WORDS: Readonly<Record<Key, readonly [more: Badge, less: Badge | null]>> = { L: ["EXP+", "EXP-"], warm: ["WB-WARM", "WB-COOL"], green: ["WB-GRN", "WB-MAG"], blown: ["CLIP", null], crushed: ["SHAD", null] };

function middleOf(list: readonly Measured[]): Middle {
  const at = (of: (m: Delivered) => number): number => median(list.map((x) => of(x.m))) as number;
  const whites = list.flatMap((x) => (x.m.white ? [x.m.white] : []));
  const level = (key: "warm" | "green"): number[] => (whites[0]?.[key] ?? []).map((_, i) => median(whites.map((w) => w[key][i] as number)) as number);
  return { L: at((m) => m.L), blown: at((m) => m.blown), crushed: at((m) => m.crushed), white: whites.length === 0 ? null : { warm: level("warm"), green: level("green") } };
}

/** How far a file is from the middle, in visible steps. */
const distance = (x: Measured, mid: Middle): number =>
  (Object.keys(LEAST) as Key[]).reduce((sum, key) => sum + Math.abs(offBy(key, x.m, mid) ?? 0) / LEAST[key], 0);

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
      const by = offBy(key, x.m, middles[i] as Middle);
      return by === null ? [] : [Math.abs(by)];
    });
    return Math.max(LEAST[key], SPREAD * (median(off) ?? 0));
  };
  const limits = Object.fromEntries((Object.keys(LEAST) as Key[]).map((k) => [k, limit(k)])) as Record<Key, number>;
  return files.flatMap((x, i): OddFile[] => {
    const middle = middles[i] as Middle;
    const over = (Object.keys(LEAST) as Key[]).flatMap((key) => {
      const by = offBy(key, x.m, middle);
      if (by === null || Math.abs(by) <= limits[key]) return [];
      const badge = WORDS[key][by > 0 ? 0 : 1];
      return badge ? [{ badge, by: Math.abs(by) / limits[key] }] : [];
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
  if (has("EXP+", "EXP-")) move("exposure", evFor(odd.m.tones, odd.middle.L - odd.m.L, MOST.ev), -5, 5, 0.05);
  if (has("CLIP") && !has("EXP+")) move("highlights", -TONE_STEP, -100, 100, 1);
  if (has("SHAD") && !has("EXP-")) move("shadows", TONE_STEP, -100, 100, 1);
  if (has("WB-WARM", "WB-COOL", "WB-GRN", "WB-MAG") && odd.m.white && odd.middle.white) {
    const [kelvin, tint] = [number("temperature"), number("tint")];
    if (!raw) not.push("white balance");
    else if (kelvin === null || tint === null) not.push(NO_KELVIN);
    else {
      // The sliders name the light to correct for: a higher mired makes a picture cooler, a higher Tint more magenta.
      const { white } = odd.m;
      const [warm, green] = [middleStep(odd.middle.white.warm, white.warm), middleStep(odd.middle.white.green, white.green)];
      const to = 1e6 / Math.max(20, 1e6 / kelvin + within(warm, MOST.mired));
      settings["temperature"] = Math.min(50000, Math.max(2000, Math.round(to / 50) * 50));
      settings["tint"] = Math.min(150, Math.max(-150, Math.round(tint + within(green, MOST.tint))));
    }
  }
  return { settings, not };
}
