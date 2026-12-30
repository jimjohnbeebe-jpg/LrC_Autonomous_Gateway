// How the user's stated preferences reach the AI (GitHub issue #482, step M1 [stated: Jim, 2026-12-29, "Yes, this sounds
// good": memory inside the results of tools already in use]): as a `memory` field on a tool's result. The AI calls
// nothing extra and the user does nothing.
//   - lr_begin_session: every preference that holds for this edit (stage develop or any; the session's look, its
//     category, the photo's pipeline and the open catalog), each time, since an edit is where they matter most.
//   - any other tool: the preferences for its kind of work that hold whatever the look, unless they were told within the
//     last TELL_AGAIN_MS, and again after the preferences change. The engine cannot see that a new chat began: Claude
//     Desktop keeps one engine for all its chats [unverified], so time stands in for it. A tool of the "core" group alone
//     carries none.
// An import, a look through a card and an export need their folder before their first result, so their descriptions send
// the AI to lr_get_memory when the user says "as usual" (AS_USUAL).
// At most MAX_SHOWN are shown, the newest first; `more` says how many lr_get_memory would add. Never throws: a tool's
// result does not depend on the memory.

import type { About, MemoryStore, Preference, Stage } from "../memory/index.js";
import { holdsFor } from "../memory/index.js";

export const MAX_SHOWN = 8;
/** After how long a preference is told again [inference: the figure; a few hundred tokens every five minutes of work at most]. */
export const TELL_AGAIN_MS = 5 * 60_000;
export const MEMORY_NOTE = "The user's own standing preferences, in their words. Follow them unless this request says otherwise; lr_remember adds one when the user asks you to remember something.";
/** The memory tools show the preferences themselves, and lr_help is read before any work. */
const SILENT = new Set(["lr_remember", "lr_review_memory", "lr_get_memory", "lr_help"]);

/** A tool group (defs-shared.ts ToolGroup, not imported: that file imports tools.ts) and its kind of work; "core" has none. */
const STAGE_OF: Record<string, Stage> = { develop: "develop", masks: "develop", library: "library", culling: "culling", files: "files" };
export const stagesOf = (groups: readonly string[]): Stage[] => [...new Set(groups.flatMap((g) => STAGE_OF[g] ?? []))];

export type Shown = { note: string; preferences: Array<{ id: string; text: string }>; more?: number };

/** The newest MAX_SHOWN of `held`, as the result shows them. */
export function shown(held: readonly Preference[]): Shown | null {
  if (held.length === 0) return null;
  const newest = [...held].reverse();
  const more = newest.length - MAX_SHOWN;
  return { note: MEMORY_NOTE, preferences: newest.slice(0, MAX_SHOWN).map(({ id, text }) => ({ id, text })), ...(more > 0 ? { more } : {}) };
}

export class MemoryNotes {
  private readonly store: MemoryStore;
  private stamp = "";
  private readonly told = new Map<string, number>();

  constructor(store: MemoryStore) {
    this.store = store;
  }

  /** The preferences that hold for `about`; none when the file does not read. */
  held(about: About): Preference[] {
    try {
      return this.store.stated.read().preferences.filter((p) => holdsFor(p, about));
    } catch {
      return [];
    }
  }

  private fresh(): void {
    const stamp = this.store.stated.stamp();
    if (stamp !== this.stamp) this.told.clear();
    this.stamp = stamp;
  }

  /** lr_begin_session: all that hold for this edit. */
  forSession(about: Omit<About, "stages" | "scoped">, now: Date): Shown | null {
    this.fresh();
    const held = this.held({ ...about, stages: ["develop"], scoped: true });
    this.tell(held, now);
    return shown(held);
  }

  private tell(held: readonly Preference[], now: Date): void {
    for (const p of held) this.told.set(p.id, now.getTime());
  }

  /** Any other tool: when one that holds was not told within TELL_AGAIN_MS, those not told within it. */
  forTool(name: string, groups: readonly string[], catalog: string | undefined, now: Date): Shown | null {
    const stages = stagesOf(groups);
    if (SILENT.has(name) || name === "lr_begin_session" || stages.length === 0) return null;
    this.fresh();
    const held = this.held({ stages, catalog, scoped: false }).filter((p) => now.getTime() - (this.told.get(p.id) ?? -Infinity) >= TELL_AGAIN_MS);
    this.tell(held, now);
    return shown(held);
  }
}
