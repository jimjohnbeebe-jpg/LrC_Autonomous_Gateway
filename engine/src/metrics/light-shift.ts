// From how a finished picture differs to how far a slider must go (GitHub issue #401, the fix list): exposure in EV, white
// balance in mired and Tint. An estimate, to be checked after it is written (docs\reports\phase11\EXPORTS-401.md).
//   exposure  RISE, how fast Lightroom's Exposure moves each lightness. Its tone curve is steep in the dark tones and flat in
//             the light ones, so one figure for a whole picture goes too far on a dark one (run 2 of that report)
//   warmth    a pixel's colour in CIE 1960 uv along the line of black-body colours at about 6500 K (sRGB's white), in mired:
//             steps of mired look alike at any colour temperature, steps of kelvin do not. The line: Krystek's
//             approximation [handle: https://en.wikipedia.org/wiki/Planckian_locus "Approximation"]
//   green     its distance across that line, times 3000, the scale of Adobe's DNG SDK [unverified: from memory of its
//             dng_temperature.cpp, not opened here]
// Light of another colour moves all colours of a picture the same way; a red dress or a lawn moves only some. So a picture is
// kept as levels, the values that 20 to 80 % of its pixels lie under, and only what all levels share counts (shared). The mean
// of its greyest pixels, used before, hides a cast: in a warmer picture other pixels are the greyest (run 2).

import type { Lab } from "./types.js";

const WHITE = { x: 0.95047, z: 1.08883 } as const;
const PER_DUV = 3000;
const cubed = (f: number): number => (f > 6 / 29 ? f ** 3 : (116 * f - 16) / (24389 / 27));

type Xyz = readonly [number, number, number];
export function xyzOf({ L, a, b }: Lab): Xyz {
  const fy = (L + 16) / 116;
  return [WHITE.x * cubed(fy + a / 500), cubed(fy), WHITE.z * cubed(fy - b / 200)];
}
function uvOf([x, y, z]: Xyz): [number, number] {
  const d = x + 15 * y + 3 * z;
  return [(4 * x) / d, (6 * y) / d];
}

/** The colour of a black body, in uv. */
export function blackBody(mired: number): [number, number] {
  const t = 1e6 / mired;
  return [
    (0.860117757 + 1.54118254e-4 * t + 1.28641212e-7 * t * t) / (1 + 8.42420235e-4 * t + 7.08145163e-7 * t * t),
    (0.317398726 + 4.22806245e-5 * t + 4.20481691e-8 * t * t) / (1 - 2.89741816e-5 * t + 1.61456053e-7 * t * t),
  ];
}
/** uv per mired at 6500 K. */
const ALONG = ((): [number, number] => {
  const at = 1e6 / 6500;
  const [warm, cool] = [blackBody(at + 1), blackBody(at - 1)];
  return [(warm[0] - cool[0]) / 2, (warm[1] - cool[1]) / 2];
})();
const [U0, V0] = uvOf([WHITE.x, 1, WHITE.z]);

const SIZE = Math.hypot(...ALONG);

/** How warm (mired) and how green (Tint) a colour is, against grey. Not for black. */
export function whiteOf(color: Xyz): { warm: number; green: number } {
  const [u, v] = uvOf(color);
  const [du, dv] = [u - U0, v - V0];
  return { warm: (du * ALONG[0] + dv * ALONG[1]) / SIZE ** 2, green: ((dv * ALONG[0] - du * ALONG[1]) / SIZE) * PER_DUV };
}
/** whiteOf the other way: a colour, with Y = 1. */
export function colourOf({ warm, green }: { warm: number; green: number }): Xyz {
  const [along, across] = [warm * SIZE, green / PER_DUV];
  const [u, v] = [U0 + (along * ALONG[0] - across * ALONG[1]) / SIZE, V0 + (along * ALONG[1] + across * ALONG[0]) / SIZE];
  return [(3 * u) / (2 * v), 1, (4 - u - 10 * v) / (2 * v)];
}

/** The value under which each of these shares of a list lies. */
export function levels(values: readonly number[], shares: readonly number[]): number[] {
  const sorted = [...values].sort((x, y) => x - y);
  return shares.map((s) => sorted[Math.round(s * (sorted.length - 1))] as number);
}

const between = (from: readonly number[], to: readonly number[]): number[] => from.map((v, i) => (to[i] as number) - v);

/** The step that every level makes from `from` to `to`: the smallest one, or 0 when they do not all go the same way. */
export function shared(from: readonly number[], to: readonly number[]): number {
  const steps = between(from, to);
  const same = steps.every((s) => s > 0) || steps.every((s) => s < 0);
  return same ? steps.reduce((least, s) => (Math.abs(s) < Math.abs(least) ? s : least)) : 0;
}

/** The middle one of the steps from `from` to `to`: nearer to the slider's step than the smallest, once it is known to be one. */
export const middleStep = (from: readonly number[], to: readonly number[]): number => levels(between(from, to), [0.5])[0] as number;

/**
 * L* -> how many L* one EV of Exposure moves it, measured on six photos: their 1, 5, 50, 95 and 99 % levels before and after
 * +0.5 EV in Lightroom [handle: docs\reports\phase3\P3\p3_check_2026-09-27T14-00-37-507Z.json fixtures[*].session_b.probe;
 * engine\tests\export-odd.test.ts holds the levels]. In between, a straight line. The ends are [inference].
 */
const RISE = [[0, 0.5], [2, 2], [8, 12], [15, 15.5], [28, 17], [39, 20], [50, 21.5], [73, 18], [86, 14], [95, 8], [100, 3]] as const;
const EV_STEP = 0.05;

function rise(L: number): number {
  const i = Math.max(1, RISE.findIndex(([at]) => L <= at));
  const [[x0, y0], [x1, y1]] = [RISE[i - 1] as readonly [number, number], RISE[i] as readonly [number, number]];
  return y0 + ((y1 - y0) * (L - x0)) / (x1 - x0);
}

/** The lightness that `L` has after `ev` more exposure. */
export function exposed(L: number, ev: number): number {
  const steps = Math.ceil(Math.abs(ev) / EV_STEP);
  let to = L;
  for (let i = 0; i < steps; i++) to = Math.min(100, Math.max(0, to + (rise(to) * ev) / steps));
  return to;
}

/** The EV, at most `most` either way, that takes the mean lightness of a picture with these tones (evenly spread levels) `by` L* up or down. */
export function evFor(tones: readonly number[], by: number, most: number): number {
  const mean = (ev: number): number => tones.reduce((sum, L) => sum + exposed(L, ev), 0) / tones.length;
  const goal = mean(0) + by;
  let [low, high] = [-most, most];
  while (high - low > 0.01) {
    const ev = (low + high) / 2;
    if (mean(ev) < goal) low = ev;
    else high = ev;
  }
  return Math.round(((low + high) / 2) * 100) / 100;
}
