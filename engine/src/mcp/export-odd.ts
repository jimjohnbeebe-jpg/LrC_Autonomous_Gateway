// Which exported files stand out from their scene, and what would bring them back (GitHub issue #401, the check of exported
// files): pure functions over what metrics\delivered.ts measured. Our own method; nothing of it is taken from the project the
// issue names (AGPL).
//   By the picture: each file is held against the median of the photos of its scene that show the same thing: laid out alike and
//   taken close in time (export-peers.ts). It is odd when it is further off than LEAST, which one would see, and further than
//   3 times what those photos differ among themselves. A file with hardly any photo like it is not judged this way.
//   By the settings: its Exposure is off from that of the photos taken around it (export-peers.ts exposureOff). That finds a
//   slider moved by mistake where no photo is like it.
// The limits are [inference], to be judged on a real shoot (docs\reports\phase11\EXPORTS-401.md).

import { balanceFor, evFor, levels, middleStep, shared, type Delivered } from "../metrics/index.js";
import type { CanonicalSettings } from "../params/index.js";
import { MIN_PEERS, exposureOff, peersOf, type ExposureOff, type Measured } from "./export-peers.js";
import { median } from "./scenes.js";

export const BADGES = ["EXP+", "EXP-", "CLIP", "SHAD", "WB-WARM", "WB-COOL", "WB-GRN", "WB-MAG"] as const;
export type Badge = (typeof BADGES)[number];
/** L*, mired, Tint, and % of the pixels. Half a stop is about 8 L* in the midtones. */
const LEAST = { L: 8, warm: 12, green: 12, blown: 1, crushed: 3 } as const;
type Key = keyof typeof LEAST;
const SPREAD = 3 * 1.4826; // a median deviation as a standard deviation
/** Fewer files in a scene than this have no middle to hold one against. */
export const MIN_IN_SCENE = 5;
/** Blown or crushed tones alone, in a photo as bright as those like it, are mostly a window or a lamp that shows more: then they must be off this many times as much. */
const TONES_ALONE = 5;
/** The white balance sliders within this of the others', and a warmer picture is more likely another content: it must be off this many times as much. */
const SAME_SLIDERS = { mired: 5, tint: 3, times: 2 } as const;

export type { Measured };
export type Middle = { L: number; blown: number; crushed: number; white: Delivered["white"] };
export type OddFile = Measured & {
  scene: number;
  badges: Badge[];
  /** How many times over the limit, at its worst. */
  by: number;
  /** Of the photos like it; null when there are too few. */
  middle: Middle | null;
  /** Set when its Exposure is off from its neighbours'. */
  exposure_off?: ExposureOff;
  /** The most typical of the photos like it, or else the one most like it, to look at beside it. */
  like: Measured;
};

/** How far a file is from the middle; the colours by what all its levels share, so that a red dress is no warm light. Null: not known. */
function offBy(key: Key, m: Delivered, mid: Middle): number | null {
  if (key === "warm" || key === "green") return m.white && mid.white ? shared(mid.white[key], m.white[key]) : null;
  return m[key] - mid[key];
}
const KEYS = Object.keys(LEAST) as Key[];
const WORDS: Readonly<Record<Key, readonly [more: Badge, less: Badge | null]>> = { L: ["EXP+", "EXP-"], warm: ["WB-WARM", "WB-COOL"], green: ["WB-GRN", "WB-MAG"], blown: ["CLIP", null], crushed: ["SHAD", null] };

function middleOf(list: readonly Measured[]): Middle {
  const at = (of: (m: Delivered) => number): number => median(list.map((x) => of(x.m))) as number;
  const whites = list.flatMap((x) => (x.m.white ? [x.m.white] : []));
  const level = (key: "warm" | "green"): number[] => (whites[0]?.[key] ?? []).map((_, i) => median(whites.map((w) => w[key][i] as number)) as number);
  return { L: at((m) => m.L), blown: at((m) => m.blown), crushed: at((m) => m.crushed), white: whites.length === 0 ? null : { warm: level("warm"), green: level("green") } };
}

/** How far a file is from the middle, in visible steps. */
const distance = (x: Measured, mid: Middle): number =>
  KEYS.reduce((sum, key) => sum + Math.abs(offBy(key, x.m, mid) ?? 0) / LEAST[key], 0);

/** Whether the white balance sliders are where those of the like photos are. */
function sameBalance(x: Measured, like: readonly Measured[]): boolean {
  const off = (key: "mired" | "tint"): number | null => {
    const mid = median(like.flatMap((p) => p.set?.[key] ?? []));
    const own = x.set?.[key] ?? null;
    return mid === null || own === null ? null : Math.abs(own - mid);
  };
  const [mired, tint] = [off("mired"), off("tint")];
  return mired !== null && tint !== null && mired <= SAME_SLIDERS.mired && tint <= SAME_SLIDERS.tint;
}

function byPicture(x: Measured, like: readonly Measured[], middle: Middle): Array<{ badge: Badge; by: number }> {
  const same = sameBalance(x, like);
  const over = KEYS.flatMap((key) => {
    const by = offBy(key, x.m, middle);
    const spread = median(like.flatMap((p) => offBy(key, p.m, middle) ?? []).map(Math.abs)) ?? 0;
    const limit = Math.max(LEAST[key], SPREAD * spread) * (same && (key === "warm" || key === "green") ? SAME_SLIDERS.times : 1);
    if (by === null || Math.abs(by) <= limit) return [];
    const badge = WORDS[key][by > 0 ? 0 : 1];
    return badge ? [{ badge, by: Math.abs(by) / limit }] : [];
  });
  const moved = over.some((o) => o.badge !== "CLIP" && o.badge !== "SHAD");
  return moved ? over : over.filter((o) => o.by > TONES_ALONE);
}

/** The odd files of scene number `n`; `files` in capture order. `few_alike`: how many could only be checked by their
 * Exposure; `unknown`: how many not even by that. */
export function oddFiles(n: number, files: readonly Measured[]): { odd: OddFile[]; few_alike: number; unknown: number } {
  if (files.length < MIN_IN_SCENE) return { odd: [], few_alike: 0, unknown: 0 };
  let [few_alike, unknown] = [0, 0];
  const odd = files.flatMap((x, i): OddFile[] => {
    const { like, nearest } = peersOf(files, i);
    const middle = like.length >= MIN_PEERS ? middleOf(like) : null;
    const over = middle ? byPicture(x, like, middle) : [];
    const told = exposureOff(files, i, like);
    if (!middle && told === "unknown") unknown++;
    else if (!middle) few_alike++;
    const set = told === "unknown" ? null : told;
    // One that looks the other way was moved for a reason: the photo needed it, and more.
    const against = set !== null && over.some((o) => o.badge === (set.by > 0 ? "EXP-" : "EXP+"));
    if (set && !against) over.push({ badge: set.by > 0 ? "EXP+" : "EXP-", by: Math.abs(set.by) / set.limit });
    if (over.length === 0) return [];
    const badges = BADGES.filter((b) => over.some((o) => o.badge === b));
    const beside = middle ? like.reduce((best, y) => (distance(y, middle) < distance(best, middle) ? y : best)) : nearest;
    return [{ ...x, scene: n, badges, by: Math.max(...over.map((o) => o.by)), middle, like: beside, ...(set && !against ? { exposure_off: set } : {}) }];
  });
  return { odd, few_alike, unknown };
}

/** No proposal goes further than this in one go: past it, the estimate is worth little. */
const MOST = { ev: 2, mired: 60, tint: 40 } as const;
/** For blown or crushed tones in a photo that is as bright as the others. */
const TONE_STEP = 30;
/** A raw just imported has none [handle: docs\reports\phase11\DEVELOP-309.md "Run 1"]. */
export const NO_KELVIN = "white balance (Lightroom reports no temperature for this photo yet, as for one just imported: set it in Develop by eye)";

/**
 * The settings, by canonical name, that would bring the photo to the middle of those like it, from the settings it has `now`; `not` names
 * what has to be done by hand. `raw`: a raw photo, whose white balance is in kelvin.
 */
export function correction(odd: Pick<OddFile, "m" | "badges" | "middle" | "exposure_off">, now: CanonicalSettings, raw: boolean): { settings: CanonicalSettings; not: string[] } {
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
  if (odd.exposure_off) move("exposure", odd.exposure_off.to - odd.exposure_off.exposure, -5, 5, 0.01);
  else if (odd.middle && has("EXP+", "EXP-")) move("exposure", evFor(odd.m.tones, odd.middle.L - odd.m.L, MOST.ev), -5, 5, 0.05);
  if (has("CLIP") && !has("EXP+")) move("highlights", -TONE_STEP, -100, 100, 1);
  if (has("SHAD") && !has("EXP-")) move("shadows", TONE_STEP, -100, 100, 1);
  if (has("WB-WARM", "WB-COOL", "WB-GRN", "WB-MAG") && odd.m.white && odd.middle?.white) {
    const [kelvin, tint] = [number("temperature"), number("tint")];
    if (!raw) not.push("white balance");
    else if (kelvin === null || tint === null) not.push(NO_KELVIN);
    else {
      const { white } = odd.m;
      const by = { warm: middleStep(white.warm, odd.middle.white.warm), green: middleStep(white.green, odd.middle.white.green) };
      const to = balanceFor({ warm: levels(white.warm, [0.5])[0] as number, green: levels(white.green, [0.5])[0] as number }, by, { mired: 1e6 / kelvin, tint }, MOST);
      settings["temperature"] = Math.min(50000, Math.max(2000, Math.round(1e6 / Math.max(20, to.mired) / 50) * 50));
      settings["tint"] = Math.min(150, Math.max(-150, Math.round(to.tint)));
    }
  }
  return { settings, not };
}
