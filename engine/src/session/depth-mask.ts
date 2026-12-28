// A new depth range on a photo without a usable depth map selects nothing (issue #361). Lightroom 16.1 fills the mask's
// depth sample all the same, with the photo open in Develop, and no route from a script gave an ordinary raw a depth map
// a mask uses: writing the mask and updating the AI settings, createNewMask, and Lens Blur first, also with the photo
// open in Develop [reported by probe P1 on Lightroom 16.1, 2026-12-28; its code is not in the repo yet]. So it is seen
// in the picture: when the new mask changed nothing, the same mask is tried once over every distance at -4 EV. If that
// changes nothing either, there is no depth to use and the masks are put back.

import { ToolError, toToolError } from "../mcp/errors.js";
import { rendersDiffer } from "../metrics/index.js";
import { everyDistance, type Correction, type SdkSettings } from "../params/index.js";
import { historyName, readSdk, render, writeTable } from "./io.js";
import type { Rendered, Session, SessionContext, Target } from "./types.js";

/** What to use where there is no depth. */
const INSTEAD =
  "Depth ranges work on photos that carry depth data, such as iPhone Portrait HEIC files. On this photo separate near from far with other masks: " +
  "background or subject, a landscape_ category (sky, mountains, ground, …) or a linear gradient; background with local.dehaze below 0 and a little local.temperature gives mist behind a subject.";

export function noDepthMap(s: Session, why: string, back: string): ToolError {
  return new ToolError("DEPTH_MAP_MISSING", `This photo has no depth map a mask can use (${why}), so a depth range selects nothing; it was taken out again ("${back}") and the pass is not used. ${INSTEAD}`, false, { session_id: s.id });
}

type Pass = { n: number; id: string; before: Correction[]; entries: Correction[]; baseline: Rendered; rendered: Rendered; historyNames: string[] };

/**
 * After the render of a new depth range: null when it shows on the photo. Otherwise the try over every distance; with
 * depth the mask asked for is written again and its settings returned, without it the pass ends in DEPTH_MAP_MISSING.
 */
export async function checkDepth(ctx: SessionContext, s: Session, t: Target, p: Pass): Promise<SdkSettings | null> {
  if (await rendersDiffer(p.baseline.jpeg, p.rendered.jpeg)) return null;
  const fingerprint = async (): Promise<string> => (await readSdk(ctx, s, t)).view.masks.fingerprint;
  const changed = (): ToolError => new ToolError("MASKS_CHANGED", "The photo's masks changed in Lightroom while a new depth range was being tested, so nothing more was written. Call lr_list_masks: the new mask may still be there, at -4 exposure over every distance.", true, { session_id: s.id });
  if ((await fingerprint()) !== p.rendered.masks) throw changed();
  const back = historyName(s, t, p.n, "mask depth revert");
  const test = historyName(s, t, p.n, "mask depth test");
  let found: boolean;
  let written: string | null = null;
  try {
    const view = ctx.deps.map.fromSdk(await writeTable(ctx, s, t, everyDistance(p.entries, p.id), test, false));
    written = view.masks.fingerprint;
    found = await rendersDiffer(p.baseline.jpeg, (await render(ctx, s, t, view, { keep: false })).jpeg);
  } catch (err) {
    if (written === null || (await fingerprint()) === written) await writeTable(ctx, s, t, p.before, back, true);
    throw toToolError(err);
  }
  if ((await fingerprint()) !== written) throw changed();
  if (!found) {
    await writeTable(ctx, s, t, p.before, back, true);
    throw noDepthMap(s, "the mask changed nothing on the photo, not even over every distance", back);
  }
  const again = historyName(s, t, p.n, "mask create");
  const sdk = await writeTable(ctx, s, t, p.entries, again, false);
  p.historyNames.push(test, again);
  return sdk;
}
