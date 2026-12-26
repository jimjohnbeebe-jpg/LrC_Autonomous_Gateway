// One capture and one put-back of the user's view in Lightroom (module, source, selection) around all the plugin commands
// of a tool call (GitHub issue #324; plugin DevelopSession.lua holdView, releaseView), and what became of the selection in
// the answer: selection_restored, and selection_note when it is not true, as lr_compare_edits names them. A plugin
// without hold_view puts the view back itself after each command and does not say how that went: the answer then has
// neither field. The plugin puts a view back on its own when this engine stops before it did.

import { randomUUID } from "node:crypto";
import { BridgeError } from "../bridge/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";
import type { ToolContext, ToolOutput } from "./tools-shared.js";

export const SELECTION_MOVED = "The photos selected in Lightroom are not the ones from before the call: tell the user, and name the photo by uuid in the next call instead of using the selection.";
export const SELECTION_UNKNOWN = "Lightroom did not say whether the selection from before the call is back: read it before using it.";
/** The put-back after a call that failed: Lightroom may not be answering, and the plugin goes on without the engine [inference: the figure]. */
const FAILED_RELEASE_MS = 15_000;

/** The answer's fields: `restored` undefined when nothing was moved, null when it is not known. */
export function selectionFields(restored: boolean | null | undefined): Record<string, unknown> {
  if (restored === undefined) return {};
  return { selection_restored: restored, ...(restored === true ? {} : { selection_note: restored === false ? SELECTION_MOVED : SELECTION_UNKNOWN }) };
}

export async function withHeldView(ctx: ToolContext, fn: () => Promise<ToolOutput>): Promise<ToolOutput> {
  const { client, allowQuiet } = ctx.deps;
  const hold_id = randomUUID();
  allowQuiet?.();
  try {
    await client.request("hold_view", { hold_id }, { timeoutMs: WRITE_TIMEOUT_MS });
  } catch (err) {
    if (err instanceof BridgeError && err.code === "unknown_command") return fn();
    throw err;
  }
  const release = async (timeoutMs: number): Promise<Record<string, unknown>> => {
    allowQuiet?.(); // Lightroom can stall longer than the heartbeat allows while it goes back
    try {
      return selectionFields((await client.request("release_view", { hold_id }, { timeoutMs })).selection_restored);
    } catch {
      return selectionFields(null);
    } finally {
      allowQuiet?.();
    }
  };
  let out: ToolOutput;
  try {
    out = await fn();
  } catch (err) {
    const fields = await release(FAILED_RELEASE_MS);
    const note = fields["selection_note"]; // the selection is not back, or that is not known
    if (note === undefined) throw err;
    const e = toToolError(err, client.hello());
    throw new ToolError(e.code, `${e.message} ${String(note)}`, e.recoverable, { ...(e.details as object | undefined), ...fields });
  }
  const fields = await release(WRITE_TIMEOUT_MS);
  const { selection_note: _note, ...logged } = fields;
  return { ...out, json: { ...out.json, ...fields }, log: { ...out.log, ...logged } };
}
