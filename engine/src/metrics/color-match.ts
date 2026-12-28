// The measuring loop of lr_match_color (GitHub issue #427): three Point Color shifts are tried, the rendered patch is
// measured, and the next try follows from what the last ones did. How far Lightroom moves a color per unit of a shift is
// not documented, so it is learned from the renders: Broyden's method with damped steps
// [handle: https://en.wikipedia.org/wiki/Broyden%27s_method]. The first guess, the damping and the limits are ours [inference].

import { deltaE00 } from "./delta-e.js";
import type { Lab } from "./types.js";

/** Hue, saturation and lightness shifts, -1..1 each, as Point Color stores them. */
export type Shifts = [number, number, number];
type Row = [number, number, number];

/** Below this chroma a color is close to gray: it has no hue to follow. */
export const GRAY_CHROMA = 6;
/** The largest change of one shift from one try to the next. */
const STEP = 0.5;
const chroma = (c: Lab): number => Math.hypot(c.a, c.b);

/** `color` against `target`, about in L*a*b* units: hue (as an arc), chroma, lightness. */
function residual(target: Lab, color: Lab): Row {
  const [ct, cc] = [chroma(target), chroma(color)];
  const turn = Math.atan2(color.b * target.a - color.a * target.b, color.a * target.a + color.b * target.b);
  return [turn * Math.sqrt(ct * cc), cc - ct, color.L - target.L];
}

const dot = (a: Row, b: Row): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const det = ([a, b, c]: [Row, Row, Row]): number => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);

/** The damped least-squares step: (JtJ + damping) x = -Jt r, by Cramer's rule. */
function solve(j: [Row, Row, Row], r: Row, damping: number): Row {
  const column = (i: number): Row => [j[0][i]!, j[1][i]!, j[2][i]!];
  const cols = [0, 1, 2].map(column) as [Row, Row, Row];
  const m = cols.map((a, i) => cols.map((b, k) => dot(a, b) + (i === k ? damping : 0))) as [Row, Row, Row];
  const v = cols.map((c) => -dot(c, r)) as Row;
  const d = det(m);
  return [0, 1, 2].map((i) => det(m.map((row, k) => row.map((x, c) => (c === i ? v[k]! : x))) as [Row, Row, Row]) / d) as Row;
}

/** One photo's search. `lightness` false: the lightness shift stays 0 and lightness does not count. */
export class ColorSearch {
  private readonly target: Lab;
  private readonly lightness: boolean;
  private jacobian: [Row, Row, Row];
  private damping = 4;
  private readonly tried = new Set<string>();
  private last: { shifts: Shifts; r: Row };
  best: { shifts: Shifts; lab: Lab; difference: number };
  /** Tries in a row that did not bring the color closer. */
  stalled = 0;

  constructor(target: Lab, start: Lab, lightness: boolean) {
    this.target = target;
    this.lightness = lightness;
    const c = Math.max(chroma(start), GRAY_CHROMA);
    // A full shift: 45 degrees of hue, the chroma doubled, 30 of lightness. Only where the search starts from.
    this.jacobian = [[(Math.PI / 4) * c, 0, 0], [0, c, 0], [0, 0, 30]];
    const shifts: Shifts = [0, 0, 0];
    this.tried.add(shifts.join());
    this.last = { shifts, r: this.off(start) };
    this.best = { shifts, lab: start, difference: this.difference(start) };
  }

  /** CIEDE2000 from the target; without its lightness part when lightness is left alone. */
  difference(color: Lab): number {
    const d = deltaE00(this.target, color);
    return this.lightness ? d.total : d.color;
  }

  /** The shifts to try next, in steps of 0.01 as the sliders have; null when there is nothing new to try. */
  next(): Shifts | null {
    const from = this.best;
    const step = solve(this.jacobian, this.off(from.lab), this.damping);
    const shifts = from.shifts.map((s, i) => {
      if (i === 2 && !this.lightness) return 0;
      const to = Math.max(-1, Math.min(1, s + Math.max(-STEP, Math.min(STEP, step[i]!))));
      return Math.round(to * 100) / 100 + 0; // + 0: never -0
    }) as Shifts;
    return this.tried.has(shifts.join()) ? null : shifts;
  }

  /** What the render showed at `shifts`. */
  measured(shifts: Shifts, lab: Lab): void {
    this.tried.add(shifts.join());
    const r = this.off(lab);
    const moved = shifts.map((s, i) => s - this.last.shifts[i]!) as Row;
    const size = dot(moved, moved);
    if (size > 0) {
      const wrong = this.jacobian.map((row, i) => r[i]! - this.last.r[i]! - dot(row, moved)) as Row;
      this.jacobian = this.jacobian.map((row, i) => row.map((x, k) => x + (wrong[i]! * moved[k]!) / size)) as [Row, Row, Row];
    }
    const difference = this.difference(lab);
    if (difference < this.best.difference - 0.1) {
      this.stalled = 0;
      this.damping /= 2;
    } else {
      this.stalled++;
      this.damping *= 8;
    }
    if (difference < this.best.difference) this.best = { shifts, lab, difference };
    this.last = { shifts, r };
  }

  private off(color: Lab): Row {
    const r = residual(this.target, color);
    return this.lightness ? r : [r[0], r[1], 0];
  }
}

/**
 * A measured color as the source of a Point Color swatch: hue 0-6, saturation and value of its linear ProPhoto RGB
 * [inference: Lightroom stored a luminance range centered on 0.735, 0.5 in sRGB's curve, for a swatch with SrcLum 0.5, and a
 * saturation range centered on SrcSat itself (docs\reports\phase11\MASK-CONTROLLER.md, step `point_color`)]. Only
 * where Lightroom centers the range depends on it; the shifts are judged by the render.
 */
export function swatchSource(lab: Lab): { src_hue: number; src_sat: number; src_lum: number } {
  const f = (lab.L + 16) / 116;
  const back = (t: number): number => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  // L*a*b* is relative to its white, so scaling by D50's adapts D65 to it (von Kries in XYZ, close enough for a range's center).
  const [X, Y, Z] = [0.9642 * back(f + lab.a / 500), back(f), 0.8249 * back(f - lab.b / 200)];
  // XYZ D50 to linear ProPhoto (ROMM) RGB [handle: http://www.brucelindbloom.com/index.html?Eqn_RGB_XYZ_Matrix.html].
  const rgb = [1.3459433 * X - 0.2556075 * Y - 0.0511118 * Z, -0.5445989 * X + 1.5081673 * Y + 0.0205351 * Z, 1.2118128 * Z].map((v) => Math.min(1, Math.max(0, v)));
  const [r, g, b] = rgb as [number, number, number];
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const span = max - min;
  const hue = span === 0 ? 0 : max === r ? ((g - b) / span + 6) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  const digits = (v: number): number => Math.round(v * 1e4) / 1e4;
  // % 6: a hue of 5.99999 rounds to 6, which is 0.
  return { src_hue: digits(hue) % 6, src_sat: max === 0 ? 0 : digits(span / max), src_lum: digits(max) };
}
