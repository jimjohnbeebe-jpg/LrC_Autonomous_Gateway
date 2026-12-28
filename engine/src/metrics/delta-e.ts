// CIEDE2000 colour difference between two L*a*b* colours, kL = kC = kH = 1 (issue #396, first slice): the formula of
// Sharma, Wu and Dalal 2005 [handle:
// https://hajim.rochester.edu/ece/sites/gsharma/papers/CIEDE2000CRNAFeb05.pdf], checked against all 34 pairs
// of their published test data [handle: tests\metrics-delta-e.test.ts, tests\fixtures\ciede2000testdata.txt].

import { round, type DeltaE, type Lab } from "./types.js";

const RAD = Math.PI / 180;
const POW25_7 = 25 ** 7;

/** `total` is dE00; `color` is the same sum without its lightness term, so plain brightening counts for little. Rounded to 4 decimals. */
export function deltaE00(one: Lab, two: Lab): DeltaE {
  const c7 = ((Math.hypot(one.a, one.b) + Math.hypot(two.a, two.b)) / 2) ** 7;
  const g = 1 + 0.5 * (1 - Math.sqrt(c7 / (c7 + POW25_7)));
  const a1 = one.a * g;
  const a2 = two.a * g;
  const C1 = Math.hypot(a1, one.b);
  const C2 = Math.hypot(a2, two.b);
  const hue = (a: number, b: number): number => (Math.atan2(b, a) / RAD + 360) % 360; // atan2(0, 0) is 0: grey has no hue
  const h1 = hue(a1, one.b);
  const h2 = hue(a2, two.b);
  const grey = C1 * C2 === 0;
  // Hue turn and mean hue, the short way round the circle.
  let dh = grey ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const sum = h1 + h2;
  const h = grey ? sum : Math.abs(h1 - h2) <= 180 ? sum / 2 : sum < 360 ? (sum + 360) / 2 : (sum - 360) / 2;
  const L = (one.L + two.L) / 2;
  const C = (C1 + C2) / 2;
  const T = 1 - 0.17 * Math.cos((h - 30) * RAD) + 0.24 * Math.cos(2 * h * RAD) + 0.32 * Math.cos((3 * h + 6) * RAD) - 0.2 * Math.cos((4 * h - 63) * RAD);
  const RT = -Math.sin(60 * Math.exp(-(((h - 275) / 25) ** 2)) * RAD) * 2 * Math.sqrt(C ** 7 / (C ** 7 + POW25_7));
  const l = (two.L - one.L) / (1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2));
  const c = (C2 - C1) / (1 + 0.045 * C);
  const H = (2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * RAD)) / (1 + 0.015 * C * T);
  const color = Math.max(0, c * c + H * H + RT * c * H); // never below 0 but for rounding: |RT| < 2
  return { total: round(Math.sqrt(l * l + color)), color: round(Math.sqrt(color)) };
}
