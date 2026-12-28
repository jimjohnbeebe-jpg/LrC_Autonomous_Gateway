// What a mask's Amount and Glow need of a mask pass (issue #426): Glow is refused on a Lightroom that does not have
// it, and when Lightroom does not keep either value as written, the masks are put back at once, so that a value it
// dropped does not leave the pass half made.

import { lrcOlderThan } from "../bridge/index.js";
import { ToolError, featureUnavailable, toToolError } from "../mcp/errors.js";
import { newerSliders, type Correction, type MaskOp, type SdkSettings } from "../params/index.js";
import { writeTable } from "./io.js";
import type { Session, SessionContext, Target } from "./types.js";

type Hello = Parameters<typeof featureUnavailable>[1];

/** Before anything is sent: FEATURE_UNAVAILABLE when a local slider is newer than this Lightroom. */
export function checkNewerSliders(hello: Hello, sliders: Record<string, number> | undefined): void {
  const missing = newerSliders(sliders).find(({ since }) => lrcOlderThan(hello?.lrc_version, since));
  if (missing) throw featureUnavailable(`The mask slider ${missing.name}`, hello, `it needs Lightroom Classic ${missing.since} or later. Nothing was written. Leave ${missing.name} out.`, { parameter: missing.name, needs: missing.since });
}

/** Run a pass's table write; when it asked for an Amount or a newer slider and Lightroom did not keep the table as written, write `before` back and say so. */
export async function putBackUnless(ctx: SessionContext, s: Session, t: Target, pass: { op: MaskOp; before: readonly Correction[]; undoName: string }, write: () => Promise<SdkSettings>): Promise<SdkSettings> {
  try {
    return await write();
  } catch (err) {
    const { op, before, undoName } = pass;
    const e = toToolError(err);
    const asked = op.op === "delete" ? [] : [...(op.amount !== undefined ? ["amount"] : []), ...newerSliders(op.sliders).map((p) => p.name)];
    if (e.code !== "WRITE_NOT_TAKEN" || asked.length === 0) throw err;
    const back = await writeTable(ctx, s, t, before, undoName, true, true).then(() => null, (second: unknown) => toToolError(second).message);
    const outcome = back === null ? `The masks were put back ("${undoName}") and the pass is not used` : `Putting the masks back failed too (${back})`;
    throw new ToolError(e.code, `${e.message} It was asked for ${asked.join(" and ")}, which this Lightroom may not take that way. ${outcome}; the other changes work without ${asked.join(" and ")}.`, false, e.details);
  }
}
