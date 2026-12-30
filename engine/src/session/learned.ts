// The user's learned preferences in an edit (GitHub issue #482, step M2): offsets on single sliders that the engine found
// in the user's own corrections and the user approved (memory\learned.ts). The mcp layer hands them in with
// lr_begin_session's arguments (BeginArgs.learned), so this module reads no memory. Pass 0 adds each to its slider
// like a look's prior, within the slider's range (pass0.ts planPass0); only a name the parameter map knows as a number
// on this photo's pipeline is taken. With no look, pass 0 writes nothing (issue #108), so they are told to the AI and
// not written. The session log names them (`learned`), so later counts know what the edit started from.

import type { LoadedIntent } from "../intents/index.js";
import { lightroomLabel, type FromSdkResult, type ParamMap } from "../params/index.js";
import type { BeginArgs, LearnedPrior, Session } from "./types.js";

/** Those that hold for this look and photo, as the mcp layer gives them, checked against the parameter map. Never throws: an edit does not depend on the memory. */
export function learnedFor(map: ParamMap, args: BeginArgs, loaded: LoadedIntent, view: Pick<FromSdkResult, "pipeline" | "settings">): LearnedPrior[] {
  try {
    const given = args.learned?.({ intent_id: loaded.intent.id, category: loaded.source === "none" ? undefined : loaded.intent.category, pipeline: view.pipeline }) ?? [];
    return given.filter((l) => Number.isFinite(l.value) && map.spec(l.name, view.pipeline)?.kind === "number" && typeof view.settings[l.name] === "number");
  } catch {
    return [];
  }
}

/** What pass 0 adds: nothing with no look. */
export function learnedPriors(s: Pick<Session, "intent"> & { learned?: readonly LearnedPrior[] | undefined }): Record<string, number> {
  if (s.intent.source === "none") return {};
  return Object.fromEntries((s.learned ?? []).map((l) => [l.name, l.value]));
}

/**
 * A learned preference whose slider pass 0 did not start from its offset (Lightroom's Auto Tone set it, tone_mode
 * "auto"; or a monochrome profile dropped it) is not in force in this edit: it leaves the begin result and the log, so
 * the user's moves in this edit are not counted as what remains after it (Greptile, PR #493).
 */
export function dropUnused(s: Pick<Session, "learned" | "log">, unused: readonly string[]): void {
  if (unused.length === 0) return;
  s.learned = s.learned.filter((l) => !unused.includes(l.name));
  if (s.learned.length > 0) s.log.learned = s.learned.map(({ id, name, value }) => ({ id, name, value }));
  else delete s.log.learned;
}

const WRITTEN = "Learned from the user's own slider corrections and approved by them. The edit has already started each of these sliders that much away from the look's starting point (`offset`; `pass0_applied` has the values): keep to that side, do not edit it back, and say once to the user, in the words of `why`, that you started from what you learned. Where a stated preference in `memory` says otherwise, that one comes first: tell the user the two disagree.";
const TOLD = "Learned from the user's own slider corrections and approved by them. With no look nothing was written at the start, so aim for these yourself: set each of these sliders by about its offset further than you otherwise would, and say once to the user that you did. Where a stated preference in `memory` says otherwise, that one comes first: tell the user the two disagree.";

/** The begin result's `learned`. */
export function learnedJson(s: Pick<Session, "intent" | "learned">): Record<string, unknown> {
  if (s.learned.length === 0) return {};
  return { learned: s.learned.map((l) => ({ id: l.id, name: l.name, label: lightroomLabel(l.name), offset: l.value, why: l.why })), learned_note: s.intent.source === "none" ? TOLD : WRITTEN };
}
