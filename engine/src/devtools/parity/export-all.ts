// For the checks of exported files (GitHub issue #401): an export with its record, and a tool called until it has finished.

import type { Json } from "../library-check.js";
import type { Kit } from "./check.js";

const MOST_CALLS = 60;

/** `uuids` as JPEGs of 1600 px in `folder`, with the export record; the photos that failed. */
export async function exportAll(kit: Kit, uuids: readonly string[], folder: string): Promise<unknown[]> {
  const failed: unknown[] = [];
  let [left, done] = [[...uuids], 0];
  for (let i = 0; left.length > 0 && i < MOST_CALLS; i++) {
    const j = await kit.call("lr_export_photos", { uuids: left, folder, format: "jpeg", long_edge: 1600, record: true, ...(done > 0 ? { done_before: done } : {}) });
    if (typeof j["code"] === "string") throw new Error(`the export stopped: ${String(j["message"])}`);
    if (typeof j["record_error"] === "string") throw new Error(j["record_error"]);
    failed.push(...((j["failed"] as unknown[] | undefined) ?? []));
    const next = (j["not_yet"] as string[] | undefined) ?? [];
    done += left.length - next.length;
    left = next;
  }
  if (left.length > 0) throw new Error(`${left.length} photos were not exported after ${MOST_CALLS} calls`);
  return failed;
}

/** Calls again with the `id` of the answer until it is `complete`. */
export async function toTheEnd(kit: Kit, tool: string, first: Json, id: "scene_id" | "audit_id"): Promise<Json> {
  let last = await kit.call(tool, first);
  for (let i = 0; last["complete"] === false && i < MOST_CALLS; i++) last = await kit.call(tool, { [id]: last[id] });
  return last;
}
