// How much of a box a change map (change-map.ts) marks: whether a removal reached a subject that was to stay (issue #373).

import { CHANGE_THRESHOLD, type ChangeMap } from "./change-map.js";
import { boxToRect, type RegionBox } from "./regions.js";
import { round } from "./types.js";

/** The % of the pixels of `box` that changed. */
export function changedInside(map: ChangeMap, box: RegionBox): number {
  const r = boxToRect(box, map.width, map.height);
  let changed = 0;
  for (let y = r.top; y < r.top + r.height; y++) {
    for (let x = r.left; x < r.left + r.width; x++) if ((map.distance[y * map.width + x] as number) >= CHANGE_THRESHOLD) changed++;
  }
  return round((changed / (r.width * r.height)) * 100, 2);
}
