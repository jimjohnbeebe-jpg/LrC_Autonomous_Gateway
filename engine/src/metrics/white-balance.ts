// Which Temp and Tint take a cast out of a finished raw photo (GitHub issue #401, the fix list). The sliders name the colour of
// the light; Lightroom then renders that light as white. Computed here for one colour of the file, both ways of the sliders at
// once, because each moves the picture along the other's direction too (docs\reports\phase11\EXPORTS-401.md, run 3):
//   the light   Temp on the line of black-body colours, Tint across it, 3000 per unit of Duv (light-shift.ts)
//   as white    the Bradford adaptation from that light to the file's white
//               [handle: http://www.brucelindbloom.com/Eqn_ChromAdapt.html; the matrices are from memory, not opened here]
//   GAIN        the file moves further than that: Lightroom's contrast and profile strengthen colours
// That Lightroom does it this way is [inference]; the tests hold it against what run 3 measured.

import { blackBody, colourOf, whiteOf } from "./light-shift.js";

type Xyz = readonly [number, number, number];
export type Balance = { mired: number; tint: number };
export type Cast = { warm: number; green: number };

const BRADFORD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]] as const;
const BACK = [[0.9869929, -0.1470543, 0.1599627], [0.4323053, 0.5183603, 0.0492912], [-0.0085287, 0.0400428, 0.9684867]] as const;
const times = (m: ReadonlyArray<Xyz>, [x, y, z]: Xyz): Xyz => m.map((r) => r[0] * x + r[1] * y + r[2] * z) as unknown as Xyz;

/**
 * How much further a file's colours move than the light's. It differs by photo: in 24 edits of earlier sessions the middle was
 * 1.05, with 17 of them between 0.8 and 1.4; the photo of run 3 had about 1.3. Between the two, so that few go too far
 * [handle: docs\reports\phase11\EXPORTS-401.md "Run 3"].
 */
const GAIN = 1.2;
const PER_DUV = 3000;

function lightOf({ mired, tint }: Balance): Xyz {
  const [u, v] = blackBody(mired);
  const [warmer, cooler] = [blackBody(mired + 1), blackBody(mired - 1)];
  const [du, dv] = [warmer[0] - cooler[0], warmer[1] - cooler[1]];
  const off = tint / PER_DUV / Math.hypot(du, dv);
  const [p, q] = [u - dv * off, v + du * off];
  const y = (2 * q) / (2 * p - 8 * q + 4);
  const x = (3 * p) / (2 * p - 8 * q + 4);
  return [x / y, 1, (1 - x - y) / y];
}

/** How a colour of the file moves when the sliders go from `from` to `to`. */
export function castMoved(color: Cast, from: Balance, to: Balance): Cast {
  const [was, is] = [times(BRADFORD, lightOf(from)), times(BRADFORD, lightOf(to))];
  const cone = times(BRADFORD, colourOf(color));
  const moved = whiteOf(times(BACK, cone.map((c, i) => (c * (was[i] as number)) / (is[i] as number)) as unknown as Xyz));
  return { warm: (moved.warm - color.warm) * GAIN, green: (moved.green - color.green) * GAIN };
}

/** Where the sliders go so that `color` moves by `by`; each at most `most` from `from`. */
export function balanceFor(color: Cast, by: Cast, from: Balance, most: Balance): Balance {
  const within = (v: number, middle: number, reach: number): number => Math.max(middle - reach, Math.min(middle + reach, v));
  let to = from;
  // Newton's method; the slopes hardly change over the distances at hand, so a few rounds are enough.
  for (let round = 0; round < 6; round++) {
    const at = castMoved(color, from, to);
    const m = castMoved(color, from, { ...to, mired: to.mired + 1 });
    const t = castMoved(color, from, { ...to, tint: to.tint + 1 });
    const [a, b, c, d] = [m.warm - at.warm, t.warm - at.warm, m.green - at.green, t.green - at.green];
    const [w, g] = [by.warm - at.warm, by.green - at.green];
    const det = a * d - b * c;
    to = { mired: within(to.mired + (w * d - b * g) / det, from.mired, most.mired), tint: within(to.tint + (a * g - c * w) / det, from.tint, most.tint) };
  }
  return to;
}
