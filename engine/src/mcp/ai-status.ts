// What Lightroom itself says of a photo's AI edits (issue #350; the plugin's AiStatus.lua), for lr_update_ai_settings.
// `edits` comes from Lightroom Classic 16.0 on; their names are Lightroom's own text, passed through and matched only
// against each other (the same edit before and after), never against a name of ours. It listed Masking and Denoise,
// and `ok` was true when the update answered [handle: docs\reports\phase11\AI-STATUS-350.md "Observed"]; other edits and
// an edit that is out of date are [unverified].

import type { BridgeClient, CommandResult } from "../bridge/index.js";

export type AiStatus = CommandResult<"ai_status">["photos"][number];
export type AiEdit = { name: string; ok_before?: boolean; ok_after?: boolean };
type Edits = AiStatus["edits"];

/** Lightroom 16.1 names some edits by its text key, "$$$/CRaw/Filter/Title/Masking=Masking": only the words after the "=" [handle: docs\reports\phase11\QA-1.11.0.md, Gemini's problem photos run]. */
export const plainName = (name: string): string => /^\$\$\$[^=]*=([\s\S]+)$/.exec(name)?.[1] ?? name;

/** null when it cannot be had (an older plugin answers unknown_command): the update then answers as before. A read never fails the call. */
export async function aiStatusOf(client: BridgeClient, uuid: string): Promise<AiStatus | null> {
  try {
    const s = (await client.request("ai_status", { photo_uuids: [uuid] })).photos[0];
    return s === undefined ? null : s.edits ? { ...s, edits: s.edits.map((e) => ({ ...e, name: plainName(e.name) })) } : s;
  } catch {
    return null;
  }
}

/** Each edit with `ok` before and after; one listed on one side only has that side. */
export function pairEdits(before: Edits, after: Edits): AiEdit[] {
  const rest = [...(before ?? [])];
  const paired = (after ?? []).map((a): AiEdit => {
    const at = rest.findIndex((b) => b.name === a.name);
    const b = at < 0 ? undefined : rest.splice(at, 1)[0];
    return { name: a.name, ...(b?.ok !== undefined ? { ok_before: b.ok } : {}), ...(a.ok !== undefined ? { ok_after: a.ok } : {}) };
  });
  return [...paired, ...rest.map((b): AiEdit => ({ name: b.name, ...(b.ok !== undefined ? { ok_before: b.ok } : {}) }))];
}

/**
 * The status of an update of a photo without AI masks, from Lightroom's lists; null when they do not say: no list
 * (before 16.0), or an empty one while Lightroom still says an update is needed (it had only its cached status).
 */
export function judgeByStatus(before: AiStatus | null, after: AiStatus | null): { status: "updated" | "unchanged" | "sent"; reason: string } | null {
  if (!before?.edits || !after?.edits || (after.edits.length === 0 && after.needs_update !== false)) return null;
  const stale = after.edits.filter((e) => e.ok !== true).map((e) => e.name);
  if (stale.length > 0 || after.needs_update === true) {
    const which = stale.length > 0 ? stale.join(", ") : "an AI edit";
    return { status: "sent", reason: `Lightroom ran the update but still says ${which} is not up to date: it may still be working, or cannot update it` };
  }
  const was = before.needs_update === true || before.edits.some((e) => e.ok !== true);
  return was
    ? { status: "updated", reason: "Lightroom said an AI edit was out of date before the update, and says none is now" }
    : { status: "unchanged", reason: "Lightroom says no AI edit was out of date, before or after" };
}
