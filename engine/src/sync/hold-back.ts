// lr_sync_scenes (GitHub issue #401): is the shift that evens out the camera's exposure right for this photo? Shutter, aperture and
// ISO tell how much light the camera let in, not whether the camera or the light changed. At a sunrise the camera let in less because
// there was more light: such photos came out too bright, by +1.06 EV each, mean luma 126, 127 and 167 against 75 in the edited photo
// [handle: docs\reports\phase11\SCENES-401.md "Observed", 2026-12-30]. So a photo taken a while after or before the edited one is
// rendered once with its shift, and as much of the shift goes back as took it past the edited photo's brightness. Never more than
// the shift itself: a photo that is brighter or darker by what it shows keeps the look. The figures are [inference].

import { roundForSlider } from "../session/rules.js";

/** Within this time of the edited photo the light is taken to be the same, and the camera's figures count. */
export const SAME_LIGHT_SECONDS = 60;
/** Shifts below this are not looked at: a third of a stop hardly shows, and a render takes time. */
export const MIN_SHIFT = 0.4;
/** Off by less than this, in EV, the shift stays. */
const TOLERANCE = 0.35;
/**
 * EV per doubling of the mean luma in the mid tones: from L* 32 to 52 is one EV in Lightroom [handle: metrics\light-shift.ts RISE],
 * which is luma 75 to 124; the 75 and 126 above, 1.06 EV apart, say the same.
 */
const EV_PER_DOUBLING = 1.4;

/** The Exposure a photo should have, whose mean luma is `luma` at `shifted`, the look alone being `plain`, beside an edited photo of `goal`. */
export function heldBack(plain: number, shifted: number, luma: number, goal: number): number {
  const off = EV_PER_DOUBLING * Math.log2(Math.max(goal, 0.5) / Math.max(luma, 0.5));
  const past = shifted > plain ? off < -TOLERANCE : off > TOLERANCE;
  if (!past) return shifted;
  return roundForSlider("exposure", Math.min(Math.max(plain, shifted), Math.max(Math.min(plain, shifted), shifted + off)));
}
