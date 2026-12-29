// What an exported file is held against (lr_audit_exports, GitHub issue #401): the photos of its scene most like it, for how it
// looks, and those taken around it, for the Exposure it was given. Pure. A real scene is mixed: one held
// portraits by a window and dark close-ups, and one middle for the whole of it called the portraits too bright (EXPORTS-401.md
// "Run 5"). The figures are [inference].

import { alike, type Delivered } from "../metrics/index.js";
import { lightOf } from "./brackets.js";
import { median, type Frame } from "./scenes.js";

/** The sliders a file was exported with; `mired` and `tint` for a raw photo only. */
export type Sliders = { exposure: number | null; mired: number | null; tint: number | null };
/** `set`: null when it is not known. */
export type Measured = { frame: Frame; m: Delivered; set: Sliders | null };

/** Photos laid out this much alike show the same thing; with fewer than MIN_PEERS of them a file is not judged by its picture. */
export const LIKE = 0.8;
export const MIN_PEERS = 3;
/** How many like photos; an odd one or two among them do not move their median. */
const PEERS = 8;
/** Looked for among this many on each side, so that a scene of thousands stays quick. */
const REACH = 60;
/** This many photos away counts as much as being nothing alike. */
const FAR = 20;
/** The photos on each side whose Exposure counts; with fewer known ones than MIN_KNOWN nothing is said. */
const AROUND = 5;
const MIN_KNOWN = 4;
/** An Exposure this far from its neighbours', in EV, is a sign; and further than 3 times what they differ among themselves. */
const LEAST_EV = 0.7;
const SPREAD = 3 * 1.4826;

const near = (files: readonly Measured[], i: number, reach: number): number[] => {
  const width = Math.min(files.length, 2 * reach + 1);
  const from = Math.max(0, Math.min(i - reach, files.length - width));
  return Array.from({ length: width }, (_, k) => from + k).filter((k) => k !== i);
};

/** `like`: the photos that show the same thing, close in time first; `nearest`: the one most like it, however little. */
export function peersOf(files: readonly Measured[], i: number): { like: Measured[]; nearest: Measured } {
  const x = files[i] as Measured;
  const all = near(files, i, REACH)
    .map((k) => {
      const file = files[k] as Measured;
      const same = alike(x.m, file.m);
      return { file, same, cost: 1 - same + Math.abs(k - i) / FAR };
    })
    .sort((p, q) => p.cost - q.cost);
  return { like: all.filter((p) => p.same >= LIKE).slice(0, PEERS).map((p) => p.file), nearest: (all[0] as { file: Measured }).file };
}

/** `by`: how far the photo's Exposure is from the `neighbours'`, in EV; `limit`: how far it may be;
 * `to`: the Exposure to go to, the neighbours' plus what makes up for the camera. */
export type ExposureOff = { exposure: number; neighbours: number; to: number; by: number; limit: number };

/** "unknown" when it or its neighbours' cannot be told; null when the Exposure is like the neighbours', or makes up for a camera that let in more or less light than for the photos `like` it. */
export function exposureOff(files: readonly Measured[], i: number, like: readonly Measured[]): ExposureOff | "unknown" | null {
  const { frame } = files[i] as Measured;
  const exposure = (files[i] as Measured).set?.exposure ?? null;
  const around = near(files, i, AROUND).flatMap((k) => (files[k] as Measured).set?.exposure ?? []);
  if (exposure === null || around.length < MIN_KNOWN) return "unknown";
  const neighbours = median(around) as number;
  const by = exposure - neighbours;
  const limit = Math.max(LEAST_EV, SPREAD * (median(around.map((f) => Math.abs(f - neighbours))) as number));
  if (Math.abs(by) < limit) return null;
  // What the camera let in tells of the photo's own exposure only among photos of the same thing: auto ISO follows the light.
  const light = lightOf(frame.exposure);
  const usual = median(like.flatMap((f) => lightOf(f.frame.exposure) ?? []));
  const camera = light === null || usual === null ? 0 : light - usual;
  const madeUp = Math.sign(camera) === -Math.sign(by) ? -camera : 0;
  if (madeUp !== 0 && Math.abs(by - madeUp) < LEAST_EV) return null;
  const round = (n: number): number => Math.round(n * 100) / 100;
  return { exposure: round(exposure), neighbours: round(neighbours), to: round(neighbours + madeUp), by, limit };
}
