// A new depth range on a photo without a usable depth map selects nothing (issue #361). Lightroom 16.1 fills the mask's
// depth sample all the same, with the photo open in Develop, and no route from a script gave an ordinary raw a depth map
// a mask uses: writing the mask and updating the AI settings, createNewMask, and Lens Blur first, also with the photo
// open in Develop [reported by the unattended probe P1 on Lightroom 16.1, 2026-12-28: docs/reports/phase11/PARITY-PROBES.md, PR #442]. So it is seen
// in the picture: when the new mask changed nothing, the same mask is tried over every distance at -4 EV, then at +4
// EV. If neither changes anything, there is no depth to use and the masks are put back.

import { ToolError, toToolError } from "../mcp/errors.js";
import { rendersDiffer } from "../metrics/index.js";
import { everyDistance, tableInfo, tableSettings, verifyTable, type Correction, type SdkSettings } from "../params/index.js";
import { historyName, readSdk, render, writeSdk, writeTable } from "./io.js";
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
 * After the render of a new depth range: null when it shows on the photo. Otherwise the try over every distance, darker
 * and, where that shows nothing (a photo that is black already), brighter. With depth the mask asked for is written again
 * and its settings returned, without it the pass ends in DEPTH_MAP_MISSING. Whatever fails, the masks go back as they
 * were before the pass, unless they are not the ones written here.
 */
export async function checkDepth(ctx: SessionContext, s: Session, t: Target, p: Pass): Promise<SdkSettings | null> {
  if (await rendersDiffer(p.baseline.jpeg, p.rendered.jpeg)) return null;
  const changed = (): ToolError => new ToolError("MASKS_CHANGED", "The photo's masks changed in Lightroom while a new depth range was being tested, so nothing more was written. Call lr_list_masks: the new mask may still be there, at -4 or 4 exposure over every distance.", true, { session_id: s.id });
  const back = historyName(s, t, p.n, "mask depth revert");
  // Every table written here, so that a write whose answer was lost is known again when it is read.
  const ours = new Set([p.rendered.masks]);
  const isOurs = async (): Promise<boolean> => ours.has((await readSdk(ctx, s, t)).view.masks.fingerprint);
  const put = async (entries: Correction[], name: string): Promise<SdkSettings> => {
    ours.add(tableInfo(tableSettings(entries, false)).fingerprint);
    const sdk = await writeTable(ctx, s, t, entries, name, false);
    ours.add(tableInfo(sdk).fingerprint);
    p.historyNames.push(name);
    return sdk;
  };
  const putBack = async (): Promise<void> => {
    const problems = verifyTable(p.before, await writeSdk(ctx, s, t, tableSettings(p.before, true), back, true));
    if (problems.length > 0) throw new ToolError("WRITE_NOT_TAKEN", `Lightroom did not take the masks as they were: ${problems.join("; ")}.`, false);
  };
  if (!(await isOurs())) throw changed();
  try {
    for (const way of ["darker", "brighter"] as const) {
      const sdk = await put(everyDistance(p.entries, p.id, way), historyName(s, t, p.n, "mask depth test"));
      const found = await rendersDiffer(p.baseline.jpeg, (await render(ctx, s, t, ctx.deps.map.fromSdk(sdk), { keep: false })).jpeg);
      if (tableInfo((await readSdk(ctx, s, t)).sdk).fingerprint !== tableInfo(sdk).fingerprint) throw changed();
      if (found) return await put(p.entries, historyName(s, t, p.n, "mask create"));
    }
  } catch (err) {
    const cause = toToolError(err);
    if (cause.code === "MASKS_CHANGED") throw cause;
    try {
      if (!(await isOurs())) throw changed();
      await putBack();
    } catch (err2) {
      const left = toToolError(err2);
      if (left.code === "MASKS_CHANGED") throw left;
      throw new ToolError(cause.code, `${cause.message} The new depth range could not be taken out again (${left.message}): it may still be on the photo, at -4 or 4 exposure over every distance. The user can go back in Develop > History to the step before "${historyName(s, t, p.n, "mask create")}".`, cause.recoverable, { session_id: s.id });
    }
    throw cause;
  }
  await putBack();
  throw noDepthMap(s, "the mask changed nothing on the photo, neither darker nor brighter over every distance", back);
}
