// How the user's stated preferences reach the AI (GitHub issue #482, step M1 [stated: Jim, 2026-12-29, "Yes, this sounds
// good": memory inside the results of tools already in use]): as a `memory` field on a tool's result. The AI calls
// nothing extra and the user does nothing.
//   - lr_begin_session: every preference that holds for this edit (stage develop or any; the session's look, its
//     category, the photo's pipeline and the open catalog), each time, since an edit is where they matter most.
//   - any other tool: the preferences for its kind of work that hold whatever the look, once per engine run, and again
//     after the preferences change. A tool of the "core" group alone carries none.
// At most MAX_SHOWN are shown, the newest first; `more` says how many lr_get_memory would add. Never throws: a tool's
// result does not depend on the memory.

import type { About, MemoryStore, Preference, Stage } from "../memory/index.js";
import { holdsFor } from "../memory/index.js";

export const MAX_SHOWN = 8;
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
  private readonly told = new Set<string>();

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
  forSession(about: Omit<About, "stages" | "scoped">): Shown | null {
    this.fresh();
    const held = this.held({ ...about, stages: ["develop"], scoped: true });
    for (const p of held) this.told.add(p.id);
    return shown(held);
  }

  /** Any other tool: what its kind of work has not been told yet in this engine run. */
  forTool(name: string, groups: readonly string[], catalog: string | undefined): Shown | null {
    const stages = stagesOf(groups);
    if (SILENT.has(name) || name === "lr_begin_session" || stages.length === 0) return null;
    this.fresh();
    const held = this.held({ stages, catalog, scoped: false }).filter((p) => !this.told.has(p.id));
    for (const p of held) this.told.add(p.id);
    return shown(held);
  }
}
