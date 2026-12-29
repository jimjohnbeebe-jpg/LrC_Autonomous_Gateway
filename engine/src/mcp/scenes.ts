// How lr_segment_scenes (GitHub issue #401) splits a shoot by its light: pure functions over what was read of each photo.
// Our own method; nothing of it is taken from the project the issue names (AGPL).
//
// The light of a frame is told by its exposure settings: `ev` is the exposure bias less the light the frame let in
// (brackets.ts lightOf), so it goes up when the scene gets brighter, whether the camera or the photographer set it. The
// picture only refines this: its lightness when the exposure did not change, and the tint of its greys (metrics\neutral.ts).
//   1. A long pause always starts a scene, a short one only when the light after it is another one.
//   2. Within a run, the median of up to 5 frames before a place is held against that of 5 after it. A single odd frame or
//      a slow sunset therefore splits nothing; a step does, at the place where both sides are most even.
//   Colour and lightness count only from frames exposed as metered and neither nearly black nor nearly white, and only when at
//      least half of a side has them: the greys of a -3 EV bracket frame tell nothing of the light. A bracket is one moment.
//   3. A run of one or two frames left by a pause joins a neighbour in about the same light.
// Every figure here is [inference]: chosen on made-up shoots (tests\scenes.test.ts), to be judged on a real one
// (docs\reports\phase11\SCENES-401.md).

import type { Light } from "../metrics/index.js";
import { BRACKET_GAP_SECONDS, lightOf, type Exposure } from "./brackets.js";

/** `sharpness`: of the sharpest parts of the picture (metrics\sharp-parts.ts). */
export type Look = Light & { sharpness: number; clipped: number; /** metrics\delivered.ts layoutOf. */ layout?: number[] | undefined };
export type Frame = {
  uuid: string;
  filename: string | null;
  copy_name?: string | undefined;
  /** The original's path: a photo, its virtual copies and nothing else share it. */
  file: string;
  seconds: number;
  capture_time: string | null;
  rating: number;
  flag: number;
  exposure: Exposure | undefined;
  /** What the cached preview showed; null when Lightroom had none. */
  look: Look | null;
};
export type Sensitivity = "few" | "normal" | "many";
/** `one_scene`: the user picked these photos as one scene, so nothing is cut. */
export type SplitOptions = { gap_minutes: number; sensitivity: Sensitivity; one_scene?: boolean | undefined };
export type Why = "start" | "pause" | "light" | "color";
/** One moment: the photo and its virtual copies, and the other frames of its bracket. `look`: null when it tells nothing of the light. */
type Shot = { frames: Frame[]; at: number; ev: number | null; look: Look | null };
export type Scene = { frames: Frame[]; starts: Why };

export const DEFAULT_GAP_MINUTES = 3;
export const LONG_PAUSE_MINUTES = 60;
const WINDOW = 5;
const MIN_RUN = 3;
const STEP = { ev: 2, lightness: 25, tint: 10 } as const;
const FACTOR: Readonly<Record<Sensitivity, number>> = { few: 1.6, normal: 1, many: 0.6 };
/** After a pause, this share of a full step is enough. */
const AFTER_PAUSE = 0.4;
/** The exposure "did not change" below this, so the picture's lightness tells of the light. */
const SAME_EV = 0.5;

export function sceneLight(e: Exposure | undefined): number | null {
  const light = lightOf(e);
  return light === null ? null : (e?.bias ?? 0) - light;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}
/** A frame further than this from the metered exposure, or outside these L*, is no witness of the light's colour [inference: the figures]. */
const MAX_BIAS = 1.5;
const TELLING = [15, 85] as const;
const telling = (f: Frame): boolean => f.look !== null && Math.abs(f.exposure?.bias ?? 0) < MAX_BIAS && f.look.L >= TELLING[0] && f.look.L <= TELLING[1];
const known = (values: ReadonlyArray<number | null | undefined>): number[] => values.filter((v): v is number => v !== null && v !== undefined);

type Middle = { ev: number | null; L: number | null; a: number | null; b: number | null };
function middle(shots: readonly Shot[]): Middle {
  const most = (values: number[]): number | null => (values.length * 2 >= shots.length ? median(values) : null);
  return { ev: median(known(shots.map((s) => s.ev))), L: most(known(shots.map((s) => s.look?.L))), a: most(known(shots.map((s) => s.look?.tint?.a))), b: most(known(shots.map((s) => s.look?.tint?.b))) };
}
const apart = (x: number | null, y: number | null): number | null => (x === null || y === null ? null : Math.abs(x - y));

/** How far the light of two runs is apart, 1 = a full step; null when nothing can be compared. */
function change(x: readonly Shot[], y: readonly Shot[]): { size: number; by: "light" | "color" } | null {
  const [p, q] = [middle(x), middle(y)];
  const ev = apart(p.ev, q.ev);
  const L = apart(p.L, q.L);
  const [a, b] = [apart(p.a, q.a), apart(p.b, q.b)];
  const light = Math.max((ev ?? 0) / STEP.ev, ev === null || ev < SAME_EV ? (L ?? 0) / STEP.lightness : 0);
  const color = a === null || b === null ? 0 : Math.hypot(a, b) / STEP.tint;
  if (ev === null && L === null && a === null) return null;
  return color > light ? { size: color, by: "color" } : { size: light, by: "light" };
}

/** How uneven a run is, in steps: the sum of its frames' distances from their middle. */
function unevenness(shots: readonly Shot[]): number {
  const m = middle(shots);
  return shots.reduce((sum, s) => sum + (apart(s.ev, m.ev) ?? 0) / STEP.ev + (apart(s.look?.tint?.a ?? null, m.a) ?? 0) / STEP.tint + (apart(s.look?.tint?.b ?? null, m.b) ?? 0) / STEP.tint + (apart(s.look?.L ?? null, m.L) ?? 0) / STEP.lightness, 0);
}

type Run = { shots: Shot[]; starts: Why };

/** Rule 2, on one run without pauses. */
function splitRun(run: Run, limit: number): Run[] {
  const { shots } = run;
  let best: { at: number; by: "light" | "color"; cost: number } | null = null;
  for (let at = MIN_RUN; at <= shots.length - MIN_RUN; at++) {
    const [before, after] = [shots.slice(Math.max(0, at - WINDOW), at), shots.slice(at, at + WINDOW)];
    const c = change(before, after);
    if (!c || c.size < limit) continue;
    const cost = (unevenness(before) + unevenness(after)) / (before.length + after.length) - c.size;
    if (!best || cost < best.cost) best = { at, by: c.by, cost };
  }
  if (!best) return [run];
  return [...splitRun({ shots: shots.slice(0, best.at), starts: run.starts }, limit), ...splitRun({ shots: shots.slice(best.at), starts: best.by }, limit)];
}

function toShots(frames: readonly Frame[]): Shot[] {
  const byFile = new Map<string, Frame[]>();
  const sorted = [...frames].sort((a, b) => a.seconds - b.seconds || ((a.filename ?? "") < (b.filename ?? "") ? -1 : (a.filename ?? "") > (b.filename ?? "") ? 1 : 0));
  for (const f of sorted) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
  const moments: Frame[][] = [];
  for (const of of byFile.values()) {
    const [last, first] = [moments.at(-1), of[0] as Frame];
    // A bracket: the camera noted another bias for each of its frames, one right after the other.
    const bias = first.exposure?.bias;
    const bracket = last !== undefined && bias !== undefined && first.seconds - (last.at(-1) as Frame).seconds <= BRACKET_GAP_SECONDS && last.every((f) => f.exposure?.bias !== undefined && Math.abs(f.exposure.bias - bias) >= 1);
    if (bracket) last.push(...of);
    else moments.push([...of]);
  }
  return moments.map((frames) => {
    const metered = frames.reduce((best, f) => (Math.abs(f.exposure?.bias ?? 0) < Math.abs(best.exposure?.bias ?? 0) ? f : best));
    return { frames, at: (frames[0] as Frame).seconds, ev: sceneLight(metered.exposure), look: frames.find((f) => f.file === metered.file && telling(f))?.look ?? null };
  });
}

/** Rule 3. The neighbour nearest in light takes the frames; none does across a long pause or a full step. */
function joinSmall(runs: Run[], long: number, limit: number): Run[] {
  const out = [...runs];
  for (let i = 0; i < out.length; i++) {
    const run = out[i] as Run;
    if (run.shots.length >= MIN_RUN) continue;
    const near = [i - 1, i + 1].flatMap((n) => {
      const other = out[n];
      if (!other) return [];
      const [first, second] = n < i ? [other, run] : [run, other];
      const pause = (second.shots[0] as Shot).at - (first.shots.at(-1) as Shot).at;
      const c = change(n < i ? other.shots.slice(-WINDOW) : other.shots.slice(0, WINDOW), run.shots);
      return pause <= long && c && c.size < limit ? [{ n, size: c.size }] : [];
    });
    const to = near.sort((x, y) => x.size - y.size)[0];
    if (!to) continue;
    const from = Math.min(i, to.n);
    const [a, b] = [out[from] as Run, out[from + 1] as Run];
    out.splice(from, 2, { shots: [...a.shots, ...b.shots], starts: a.starts });
    i = Math.max(-1, from - 1);
  }
  return out;
}

export function splitScenes(frames: readonly Frame[], { gap_minutes, sensitivity, one_scene }: SplitOptions): Scene[] {
  const shots = toShots(frames);
  if (one_scene) return [{ frames: shots.flatMap((s) => s.frames), starts: "start" }];
  const limit = FACTOR[sensitivity];
  const long = LONG_PAUSE_MINUTES * 60;
  const gap = Math.min(gap_minutes, LONG_PAUSE_MINUTES) * 60;
  const runs: Run[] = [];
  let from = 0;
  for (let i = 1; i <= shots.length; i++) {
    const pause = i === shots.length ? Infinity : (shots[i] as Shot).at - (shots[i - 1] as Shot).at;
    if (pause <= gap) continue;
    // Held against the frames before the pause, back to the last scene start, and those after it, up to the next pause.
    let end = i + 1;
    while (end < shots.length && end - i < WINDOW && (shots[end] as Shot).at - (shots[end - 1] as Shot).at <= gap) end++;
    const c = pause > long ? null : change(shots.slice(Math.max(from, i - WINDOW), i), shots.slice(i, end));
    if (c && c.size < limit * AFTER_PAUSE) continue;
    runs.push({ shots: shots.slice(from, i), starts: from === 0 ? "start" : "pause" });
    from = i;
  }
  const split = joinSmall(runs, long, limit).flatMap((run) => splitRun(run, limit));
  return split.map((run) => ({ frames: run.shots.flatMap((s) => s.frames), starts: run.starts }));
}
