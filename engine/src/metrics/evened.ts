// Sharpness with the exposure evened out (GitHub issue #335), for comparing two frames or two edits of one scene:
// lr_find_duplicates only. `sharpness` itself stays as it is, the arithmetic of upstream's get_photo_stats (sharpness.ts).

import type { Metrics } from "./types.js";

/**
 * Laplacian variance over luma variance, x1000: a change of exposure scales both alike. Six images of this repo's docs folder,
 * re-exposed in linear light: from -2 to 0 EV this moved by at most 3 % and `sharpness` 3 to 4 times over; at +1 EV by 3 to
 * 28 %, the most where highlights clip; a blur of sigma 1.5 px took it to a third or less, down to a seventh
 * [handle: the PR for issue #335, "Measured"]. 0 for a frame of one tone.
 */
export function evenedSharpness(m: Pick<Metrics, "sharpness" | "luma_std">): number {
  return m.luma_std > 0 ? Math.round(((m.sharpness ?? 0) / m.luma_std ** 2) * 1e6) / 1e3 : 0;
}
