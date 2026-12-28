// Sliders the user moves in Lightroom while an edit is open (issue #379). Lightroom does not say who changed a setting, so the
// session compares: `known` is what the photo held after the engine's own last write, and what a later read finds
// otherwise is the user's. No change observer is registered (LrDevelopController.addAdjustmentChangeObserver names no
// setting, so it would only say when to make this comparison), so nothing runs in Lightroom while a slider is dragged.
//
// The user's move wins: the slider is held where they put it for the rest of the edit. A step or a correction that would
// change it leaves it out, and an undone pass keeps it. lr_step `release` lets go, when the user asks for that.

import type { SessionLogData } from "../log/index.js";
import { CAMERA_PROFILE_PARAM, CUSTOM_WHITE_BALANCE_PARAMS, WHITE_BALANCE_KEY, canonicalValuesEqual, lightroomLabel, type CanonicalSettings, type CanonicalValue, type FromSdkResult, type ParamMap, type Pipeline, type SdkSettings } from "../params/index.js";

type TargetId = "master" | "A" | "B" | "C"; // types.ts TargetId
export type UserMove = NonNullable<SessionLogData["user_moves"]>[number];
/** The parts of types.ts Session and Target this needs: importing types.ts would close an import cycle through io.ts. */
type Edit = { log: { user_moves?: UserMove[] | undefined }; moves: UserMove[]; idleNote: string | null };
type Photo = { id: TargetId; pipeline: Pipeline; known: CanonicalSettings | "unread" | null; held: Map<string, CanonicalValue> };

/**
 * After a read: what changed since the engine's last write is the user's. `known` null: pass 0 is not over, nothing is
 * compared; "unread": a write whose result is not known (it timed out), so this read is the new start. `hdrSwitched`:
 * the point curves now come from the other mode's keys (canonical.ts CurveParam), so a difference is not a move (issue #360).
 */
export function noticeMoves(s: Edit, t: Photo, now: CanonicalSettings, at: Date, hdrSwitched = false): void {
  if (t.known === null) return;
  if (t.known !== "unread") note(s, t, t.known, now, at, (name) => !(hdrSwitched && name.startsWith("tone_curve.") && Array.isArray(now[name])));
  t.known = now;
}

/**
 * After the engine's own write of `sdk`: a slider that changed though the write did not name it is a move the user made
 * meanwhile. What the write may move besides is left out: the other sliders of a part it wrote ("lens.", "grading."), and
 * the white balance numbers after a profile or either of the two [inference]. A curve or a mask moves no slider, so a move
 * made during one counts (Greptile, PR #439).
 */
export function noticeDuringWrite(s: Edit, t: Photo, sdk: SdkSettings, view: FromSdkResult, map: ParamMap, at: Date): void {
  if (t.known === null) return;
  const written = new Set(Object.keys(view.settings).filter((name) => (map.sdkKey(name, t.pipeline, view.hdr) ?? "") in sdk));
  const parts = new Set([...written].filter((n) => n.includes(".")).map((n) => n.split(".")[0]));
  const profile = view.settings[CAMERA_PROFILE_PARAM] !== (t.known === "unread" ? undefined : t.known[CAMERA_PROFILE_PARAM]);
  const balance = profile || WHITE_BALANCE_KEY in sdk;
  const own = (name: string): boolean => written.has(name) || (name.includes(".") && parts.has(name.split(".")[0])) || (balance && CUSTOM_WHITE_BALANCE_PARAMS.includes(name));
  if (t.known !== "unread") note(s, t, t.known, view.settings, at, (name) => map.spec(name, t.pipeline)?.kind === "number" && !own(name));
  t.known = view.settings;
}

function note(s: Edit, t: Photo, before: CanonicalSettings, now: CanonicalSettings, at: Date, counts: (name: string) => boolean): void {
  const found: UserMove[] = [];
  for (const [name, was] of Object.entries(before)) {
    const is = now[name];
    // A setting that comes or goes is Lightroom's doing (a profile, white balance numbers it had not worked out yet).
    if (is === undefined || canonicalValuesEqual(was, is) || !counts(name)) continue;
    found.push({ at: at.toISOString(), target: t.id, name, label: lightroomLabel(name), before: was, after: is });
    t.held.set(name, is);
  }
  if (found.length === 0) return;
  s.moves.push(...found);
  s.log.user_moves = [...(s.log.user_moves ?? []), ...found];
  s.idleNote ??= hudNote(found.map((m) => m.label));
}

const listed = (names: string[]): string => (names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));
const hudNote = (labels: string[]): string => `You moved ${listed(labels)}: ${labels.length === 1 ? "it stays" : "they stay"} where you put ${labels.length === 1 ? "it" : "them"}.`;

type Planned = { changes: Array<{ name: string }>; clamped: Array<{ name: string }>; refused: Array<{ name: string; reason: string; by: "guardrail" | "slider" | "user" }> };

/** Take the held sliders out of a plan, after letting go of the `release`d ones. Changes the plan in place. */
export function holdBack(plan: Planned, t: Photo, release: readonly string[] | undefined): void {
  for (const name of release ?? []) t.held.delete(name);
  const held = plan.changes.filter((c) => t.held.has(c.name)).map((c) => c.name);
  if (held.length === 0) return;
  plan.changes = plan.changes.filter((c) => !t.held.has(c.name));
  plan.clamped = plan.clamped.filter((c) => !t.held.has(c.name));
  plan.refused.push(...held.map((name) => ({ name, by: "user" as const, reason: `the user set ${lightroomLabel(name)} to ${JSON.stringify(t.held.get(name))} in Lightroom during this edit, so it stays; name it in release only when they ask you to change it` })));
}

/** `values` without the held sliders. */
export const withoutHeld = <V>(values: Record<string, V>, t: Pick<Photo, "held">): Record<string, V> => Object.fromEntries(Object.entries(values).filter(([name]) => !t.held.has(name)));

/** The moves Claude has not heard of yet, for the next result; one row per slider, from where it was to where it is. */
export function movesJson(s: Edit): Record<string, unknown> {
  if (s.moves.length === 0) return {};
  const rows = new Map<string, UserMove>();
  for (const m of s.moves.splice(0)) {
    const key = `${m.target} ${m.name}`;
    rows.set(key, { ...m, before: rows.get(key)?.before ?? m.before });
  }
  return {
    user_moves: [...rows.values()].map(({ at: _at, ...m }) => m),
    user_moves_note: "The user moved these in Lightroom since your last call. Take it as feedback on the edit, and say that you saw it. They stay where the user put them for the rest of this edit; your passes leave them out.",
  };
}

/** At accept: what the user corrected by hand, and the offer to keep it in a look. */
export function correctionsJson(t: Photo, final: CanonicalSettings): Record<string, unknown> {
  const rows = [...t.held.keys()].filter((name) => final[name] !== undefined).map((name) => ({ name, label: lightroomLabel(name), value: final[name] }));
  if (rows.length === 0) return {};
  return { user_corrections: rows, user_corrections_note: "The user set these by hand during the edit. Offer once to save them in the look used, or the whole edit as a new look (lr_save_intent)." };
}
