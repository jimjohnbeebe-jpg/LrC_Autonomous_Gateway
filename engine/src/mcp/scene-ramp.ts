// What each photo of a scene gets from the edited one, or the edited two, of its scene (lr_sync_scenes, GitHub issue #401).
// Pure; the writing is in tools-sync-scenes.ts, the blend of two looks in sync\blend.ts. Our own method.
//
// `ev` is what the photo's Exposure gets on top of the look, so that differences of the camera's own exposure do not show:
//   * One light (`even`): the frame that let in more light than the edited one is turned down by as much, from shutter,
//     aperture and ISO alone. Taken a while apart, the light may have changed instead: `check` (sync\hold-back.ts).
//   * A ramp: the light changes on purpose, so only the steps go: the camera's exposure is held against its own smooth
//     course through the scene, and the photo gets the difference. The two edited photos get none.
// A difference beyond MAX_EV is no metering wobble but another picture, a flash or a bracket: it gets the look alone and is
// listed for the user. The figures are [inference].

import { lightOf } from "./brackets.js";
import { median, type Frame } from "./scenes.js";
import { MIN_SHIFT, SAME_LIGHT_SECONDS } from "../sync/index.js";

export const MAX_EV = 1.5;
/** Photos on each side that a photo's place on the smooth course is taken from. */
const REACH = 4;

export type Planned = { uuid: string; filename: string | null; /** Its place between the two looks, 0..1. */ w: number; ev: number; far?: true; /** The light may have changed since the edited photo: look at the shift on a render. */ check?: true };

const round = (n: number): number => Math.round(n * 100) / 100 + 0;
const light = (f: Frame): number | null => lightOf(f.exposure);
const plan = (f: Frame, w: number, ev: number | null): Planned => ({ uuid: f.uuid, filename: f.filename, w, ev: ev === null || Math.abs(ev) > MAX_EV ? 0 : round(ev), ...(ev !== null && Math.abs(ev) > MAX_EV ? { far: true as const } : {}) });

/** Photos in the light of `source`. */
export function even(frames: readonly Frame[], source: Frame): Planned[] {
  const base = light(source);
  return frames.filter((f) => f !== source).map((f) => {
    const l = light(f);
    const p = plan(f, 0, base === null || l === null ? null : base - l);
    return Math.abs(p.ev) >= MIN_SHIFT && Math.abs(f.seconds - source.seconds) >= SAME_LIGHT_SECONDS ? { ...p, check: true as const } : p;
  });
}

/** Values through time without their steps: a running median first, so that one odd frame does not pull, then a weighted mean. */
function smooth(values: ReadonlyArray<number | null>, seconds: readonly number[]): Array<number | null> {
  const around = (i: number, reach: number): number[] => Array.from({ length: 2 * reach + 1 }, (_, k) => i - reach + k).filter((k) => k >= 0 && k < values.length);
  const calm = values.map((v, i) => (v === null ? null : median(around(i, 2).flatMap((k) => (values[k] === null ? [] : [values[k] as number])))));
  return calm.map((v, i) => {
    if (v === null) return null;
    // A line through the neighbours, read at the photo's own time, so that the ends are not pulled inwards.
    const near = around(i, REACH).flatMap((k) => (calm[k] === null ? [] : [{ t: (seconds[k] as number) - (seconds[i] as number), v: calm[k] as number, g: REACH + 1 - Math.abs(k - i) }]));
    const sum = (of: (p: (typeof near)[number]) => number): number => near.reduce((n, p) => n + p.g * of(p), 0);
    const [g, t, tt, y, ty] = [sum(() => 1), sum((p) => p.t), sum((p) => p.t * p.t), sum((p) => p.v), sum((p) => p.t * p.v)];
    const d = g * tt - t * t;
    return d < 1e-9 ? y / g : (y * tt - t * ty) / d;
  });
}

/**
 * From `first`'s look to `last`'s, in the order taken. The place follows the light itself where its course goes one way,
 * and the clock where it does not; half and half, so that a cloud does not turn the look back. Photos outside the two take
 * the nearer look.
 */
export function ramp(frames: readonly Frame[], first: Frame, last: Frame): Planned[] {
  const [from, to] = [frames.indexOf(first), frames.indexOf(last)];
  const seconds = frames.map((f) => f.seconds);
  const lights = frames.map(light);
  const course = smooth(lights, seconds);
  // The scene's own light, brighter up: what the camera let in, the other way round, without the wish for a bias.
  const scene = smooth(frames.map((f, i) => (lights[i] === null ? null : (f.exposure?.bias ?? 0) - (lights[i] as number))), seconds);
  const [a, b] = [scene[from] ?? null, scene[to] ?? null];
  const byLight = a !== null && b !== null && Math.abs(b - a) >= 0.5;
  const span = (seconds[to] as number) - (seconds[from] as number);
  let reached = 0;
  // The user edited these two by eye, so the camera's step at each is already in their looks.
  const own = (i: number): number => (lights[i] ?? 0) - (course[i] ?? 0);
  return frames.flatMap((f, i) => {
    const clock = span > 0 ? ((seconds[i] as number) - (seconds[from] as number)) / span : (i - from) / Math.max(1, to - from);
    const s = scene[i];
    if (byLight && s !== null && s !== undefined && i > from && i < to) reached = Math.max(reached, Math.min(1, Math.max(0, (s - a) / (b - a))));
    const w = i <= from ? 0 : i >= to ? 1 : Math.min(1, Math.max(0, byLight ? (clock + reached) / 2 : clock));
    if (i === from || i === to) return [];
    const l = lights[i];
    const c = course[i];
    return [plan(f, Math.round(w * 1000) / 1000, l === null || l === undefined || c === null || c === undefined ? null : c - l + own(from) * (1 - w) + own(to) * w)];
  });
}
