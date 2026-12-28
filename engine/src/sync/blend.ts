// The look between two edited photos, for lr_sync_scenes' light ramp (GitHub issue #401): each canonical setting at `w`,
// 0 = the first photo's value, 1 = the last one's.
//   * A number goes in a straight line; a raw white balance in reciprocal megakelvin (1e6 / K), in which equal steps look
//     about equally large [inference]; a colour wheel's hue the short way round, or, where one side has no
//     saturation, at the other side's hue.
//   * Two curves are read at the points of both and meet in between; Lightroom draws a smooth line through the points, so
//     the extra points move it a little [inference].
//   * What cannot lie in between (a profile, a switch, a style) is the nearer photo's, so it changes once, half way: `jumps` names it.

import type { CanonicalSettings, CanonicalValue } from "../params/index.js";
import { isChoice, roundForSlider } from "../session/rules.js";

const lerp = (a: number, b: number, w: number): number => a + (b - a) * w;

/** A curve's points as flat x, y pairs, read at `x`. */
function at(points: readonly number[], x: number): number {
  const n = points.length;
  if (x <= (points[0] as number)) return points[1] as number;
  for (let i = 2; i < n; i += 2) {
    const [x0, y0, x1, y1] = points.slice(i - 2, i + 2) as [number, number, number, number];
    if (x <= x1) return x1 === x0 ? y1 : lerp(y0, y1, (x - x0) / (x1 - x0));
  }
  return points[n - 1] as number;
}

const xOf = (points: readonly number[]): number[] => points.filter((_, i) => i % 2 === 0);
function curve(a: readonly number[], b: readonly number[], w: number): number[] {
  const xs = [...new Set([...xOf(a), ...xOf(b)])].sort((x, y) => x - y);
  return xs.flatMap((x) => [x, Math.round(lerp(at(a, x), at(b, x), w))]);
}

function hue(a: number, b: number, w: number): number {
  const way = ((b - a + 540) % 360) - 180;
  return Math.round(a + way * w + 360) % 360;
}

const isWheel = (name: string): boolean => /^grading\..+\.hue$/.test(name);
const same = (a: CanonicalValue, b: CanonicalValue): boolean => JSON.stringify(a) === JSON.stringify(b);

function between(name: string, a: CanonicalValue, b: CanonicalValue, w: number, sat: { a: unknown; b: unknown }): CanonicalValue | null {
  if (isChoice(name)) return null; // a style is stored as a number, and the one between two styles is a third style
  if (typeof a === "number" && typeof b === "number") {
    if (isWheel(name)) return sat.a === 0 ? b : sat.b === 0 ? a : hue(a, b, w);
    // A rendered photo's white balance is relative and may be 0 or below.
    if (name === "temperature" && a > 1000 && b > 1000) return Math.round(1e6 / lerp(1e6 / a, 1e6 / b, w));
    return roundForSlider(name, lerp(a, b, w));
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length >= 4 && b.length >= 4) return curve(a, b, w);
  return null;
}

/** The names that cannot be blended and differ, one side's missing ones included. */
export function jumpsOf(a: Readonly<CanonicalSettings>, b: Readonly<CanonicalSettings>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((name) => {
    const [x, y] = [a[name], b[name]];
    if (x === undefined || y === undefined) return true;
    return !same(x, y) && between(name, x, y, 0.5, { a: 1, b: 1 }) === null;
  }).sort();
}

export function blend(a: Readonly<CanonicalSettings>, b: Readonly<CanonicalSettings>, w: number): CanonicalSettings {
  if (w <= 0) return { ...a };
  if (w >= 1) return { ...b };
  const out: CanonicalSettings = {};
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y] = [a[name], b[name]];
    const near = w < 0.5 ? x : y;
    const satName = name.replace(/\.hue$/, ".sat");
    const v = x === undefined || y === undefined || same(x, y) ? near : (between(name, x, y, w, { a: a[satName], b: b[satName] }) ?? near);
    if (v !== undefined) out[name] = v;
  }
  return out;
}
