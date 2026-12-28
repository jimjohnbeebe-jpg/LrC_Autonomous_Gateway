// The picture a mask pass returns, with return_image "change_map" (issue #400, first slice) [stated: Jim, 2026-12-28,
// the change map first, the drawn sketch waits]: red where the pass changed the photo, from the two renders the pass
// makes anyway, so it needs no export of its own and suits every kind of mask. When there is nothing to show it says
// so and returns the photo as it is: the pass was undone (guardrail), or the change is under what the map can tell
// from JPEG noise (metrics\change-map.ts).

import { changeMap, CHANGE_THRESHOLD } from "../metrics/index.js";
import { changePanels } from "../preview/index.js";
import { image } from "./io.js";
import type { Done } from "./mask-result.js";
import type { MaskReturnImage, Rendered, Session } from "./types.js";

/** Below this % of the picture the changed pixels are taken for noise: 0.01 % of a 1600 x 1067 render is 171 pixels [inference]. */
const LEAST_PCT = 0.01;
const SHOWS = "what this pass changed, not the mask itself";

type Shown = { image: Buffer | null; json: Record<string, unknown> };

export async function maskImage(s: Session, mode: MaskReturnImage, before: Rendered, done: Pick<Done, "rendered" | "undone">, n: number): Promise<Shown> {
  const { rendered } = done;
  if (mode !== "change_map") return { image: await image(s, mode, before, rendered, `pass ${n - 1}`, `pass ${n}`), json: {} };
  const none = (reason: string): Shown => ({ image: rendered.jpeg, json: { change_map: { shown: false, reason: `${reason}; the image is the photo as it is now` } } });
  if (done.undone) return none("the pass was undone, so it changed nothing");
  const map = await changeMap(before.jpeg, rendered.jpeg);
  if (!map) return none("the two renders differ in size, so they cannot be compared");
  if (map.changed_pct < LEAST_PCT || !map.box) return none("the change is too small to show: the mask may select nothing, its sliders may be at 0, or the effect is very faint");
  const { jpeg } = await changePanels(rendered.jpeg, map, { map: `pass ${n} changed this (red)`, after: `pass ${n}` }, { longEdge: s.longEdge, quality: s.quality });
  return { image: jpeg, json: { change_map: { shown: true, shows: SHOWS, changed_pct: map.changed_pct, box: map.box, strength: map.strength, threshold: CHANGE_THRESHOLD } } };
}
