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
/** Lightroom keeps a filter for each source and turns it off at a switch (issue #467); its values stay in the filter bar. */
export const FILTER_OFF = "The Library filter the user had on is off now, and Lightroom did not turn it on again: tell the user, who finds its values in the filter bar.";
/** The put-back after a call that failed: Lightroom may not be answering, and the plugin goes on without the engine [inference: the figure]. */
const FAILED_RELEASE_MS = 15_000;

/** The answer's fields: `restored` undefined when nothing was moved, null when it is not known; `filter` undefined when there was no Library filter to turn on again. */
export function selectionFields(restored: boolean | null | undefined, filter?: boolean): Record<string, unknown> {
  const filtered = filter === undefined ? {} : { filter_restored: filter, ...(filter ? {} : { filter_note: FILTER_OFF }) };
  if (restored === undefined) return filtered;
  return { ...filtered, selection_restored: restored, ...(restored === true ? {} : { selection_note: restored === false ? SELECTION_MOVED : SELECTION_UNKNOWN }) };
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
      const back = await client.request("release_view", { hold_id }, { timeoutMs });
      return selectionFields(back.selection_restored, back.filter_restored);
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
    // The selection is not back, or that is not known; the filter is not on again.
    const note = [fields["selection_note"], fields["filter_note"]].filter((n) => n !== undefined).join(" ");
    if (note === "") throw err;
    const e = toToolError(err, client.hello());
    throw new ToolError(e.code, `${e.message} ${note}`, e.recoverable, { ...(e.details as object | undefined), ...fields });
  }
  const fields = await release(WRITE_TIMEOUT_MS);
  const { selection_note: _note, filter_note: _filter, ...logged } = fields;
  return { ...out, json: { ...out.json, ...fields }, log: { ...out.log, ...logged } };
}
