// From how a finished picture differs to how far a slider must go (GitHub issue #401, the fix list): exposure in EV, white
// balance in mired and Tint. A first estimate, not a measurement: Lightroom's tone curve and profile lie between its sliders
// and the file, and how well it lands there is [unverified] until the parity check has run (docs\reports\phase11\EXPORTS-401.md).
//   exposure  one EV doubles the light, so the EV between two lightnesses is log2 of their Y (CIE 1976 L*)
//   warmth    the two colours of grey in CIE 1960 uv, their distance along the line of black-body colours at about 6500 K
//             (sRGB's white), in mired: steps of mired look alike at any colour temperature, steps of kelvin do not. The
//             line: Krystek's approximation [handle: https://en.wikipedia.org/wiki/Planckian_locus "Approximation"]
//   tint      their distance across that line, times 3000, the scale of Adobe's DNG SDK [unverified: from memory of its
//             dng_temperature.cpp, not opened here]

import { round } from "./types.js";

type Tint = { a: number; b: number };
const WHITE = { x: 0.95047, z: 1.08883 } as const;
const PER_DUV = 3000;
/** The greys are compared at this lightness; only their colour counts. */
const AT_L = 60;

const cubed = (f: number): number => (f > 6 / 29 ? f ** 3 : (116 * f - 16) / (24389 / 27));

function uvOf({ a, b }: Tint): [number, number] {
  const fy = (AT_L + 16) / 116;
  const [x, y, z] = [WHITE.x * cubed(fy + a / 500), cubed(fy), WHITE.z * cubed(fy - b / 200)];
  const d = x + 15 * y + 3 * z;
  return [(4 * x) / d, (6 * y) / d];
}

function blackBody(mired: number): [number, number] {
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

/** The EV that brings a picture of mean lightness `from` to `to`. */
export function evBetween(from: number, to: number): number {
  const y = (L: number): number => cubed((Math.max(1, L) + 16) / 116);
  return round(Math.log2(y(to) / y(from)), 3);
}

/**
 * How much warmer (`mired`) and greener (`tint`) `from` looks than `to`. Added to the photo's own mired and Tint, it takes
 * the difference away: Lightroom's sliders name the light to correct for, so a higher mired makes a picture cooler and a
 * higher Tint makes it more magenta.
 */
export function whiteBetween(from: Tint, to: Tint): { mired: number; tint: number } {
  const [p, q] = [uvOf(from), uvOf(to)];
  const [du, dv] = [p[0] - q[0], p[1] - q[1]];
  const size = Math.hypot(...ALONG);
  return { mired: round((du * ALONG[0] + dv * ALONG[1]) / size ** 2, 2), tint: round(((dv * ALONG[0] - du * ALONG[1]) / size) * PER_DUV, 2) };
}
