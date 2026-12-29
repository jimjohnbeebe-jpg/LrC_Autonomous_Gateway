// The `undo` of an lr_show_photos answer, called by the checks as a model would: opens again what was open, then turns the
// Library filter on again that the switch of source turned off (GitHub issues #358, #375; docs\reports\phase11\SHOW-358-374.md).

import type { Tools } from "../mcp/index.js";
import { call, type Json } from "./library-check.js";

/** The calls an `undo` names. */
export function undoCalls(undo: unknown): { show: Json | null; filter: Json | null } {
  const text = String(undo ?? "");
  const [show, filter] = [/call lr_show_photos with (\{.*?\})\./.exec(text)?.[1], /Then call lr_set_library_filter with (\{.*\}), which/.exec(text)?.[1]];
  return { show: show === undefined ? null : (JSON.parse(show) as Json), filter: filter === undefined ? null : (JSON.parse(filter) as Json) };
}

/** The answer of the lr_show_photos call, or the first refusal. */
export async function undoShow(tools: Tools, undo: unknown): Promise<Json> {
  const { show, filter } = undoCalls(undo);
  if (show === null) return { code: "NO_UNDO", undo };
  const back = await call(tools, "lr_show_photos", show);
  if (back["code"] !== undefined || filter === null) return back;
  const on = await call(tools, "lr_set_library_filter", filter);
  return on["code"] === undefined ? back : on;
}
