// The learned preferences (GitHub issue #482, step M2): tendencies in the user's own slider corrections (tendencies.ts)
// that the user said yes to. Each is one slider's offset for one kind of edit, with the evidence it came from. An edit
// of that kind starts from it at pass 0, where it is added like a look's prior, checked against the parameter map and
// kept within the slider's range (session\learned.ts, session\pass0.ts); it is a start, never a lock.
//
// learned.json holds those in force and, per slider and kind of edit, when it was last decided on (`since`): accepted,
// adjusted, declined or forgotten. Edits from before that are not counted again for that kind, so a declined one comes
// back only if the user goes on doing it; other kinds keep their evidence (tendencies.ts decidedAt). history.jsonl gets a line for every decision. A file that does not read is left as it is and
// reported: nothing starts from it and nothing overwrites it. Nothing is written without the user's yes
// (mcp\tools-memory-learned.ts, `confirmed`).

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeJson } from "../log/index.js";
import { MemoryError, appendHistory, withLock } from "./lock.js";
import { applying, sameKind, scopeKey, sinceKey, type Proposal } from "./tendencies.js";

export const LEARNED_SCHEMA_ID = "lrc-avg/memory-learned/1";
export const MAX_LEARNED = 100;

const overlaySchema = z.strictObject({
  id: z.string().min(1),
  /** The slider's canonical name (params). */
  name: z.string().min(1),
  /** Added to the slider at pass 0. */
  value: z.number().finite(),
  pipeline: z.enum(["raw", "rendered"]),
  scope: z.strictObject({ category: z.string().min(1).optional(), intent_id: z.string().min(1).optional() }),
  accepted: z.string(),
  evidence: z.strictObject({ edits: z.number().int(), agreeing: z.number().int(), median_move: z.number(), from: z.string(), to: z.string() }),
  /** The id of the learned preference this one took the place of. */
  replaces: z.string().optional(),
});
export type Overlay = z.infer<typeof overlaySchema>;
const fileSchema = z.strictObject({ schema: z.literal(LEARNED_SCHEMA_ID), overlays: z.array(overlaySchema), since: z.record(z.string(), z.string()) });
type State = { overlays: Overlay[]; since: Record<string, string>; problem: string | null };

/** What a decision gives back; `history_saved` false: history.jsonl did not take its line (the decision stands). */
export type Decided = { overlay: Overlay | null; history_saved: boolean };

/** "your raw edits", "your raw edits with a portrait look", 'your raw edits with the look "x"', "your raw edits without a look". */
export function kindText(o: { pipeline: string; scope: Overlay["scope"] }): string {
  const files = o.pipeline === "raw" ? "raw" : "JPEG and TIFF";
  if (o.scope.intent_id === "none") return `your ${files} edits without a look`;
  if (o.scope.intent_id !== undefined) return `your ${files} edits with the look "${o.scope.intent_id}"`;
  if (o.scope.category !== undefined) return `your ${files} edits with a ${o.scope.category} look`;
  return `your ${files} edits`;
}

/** "4 lower", "0.15 higher". */
export const byText = (offset: number): string => `${Math.abs(offset)} ${offset < 0 ? "lower" : "higher"}`;

/** "you lowered it by hand in 6 of the last 7 such edits you kept, usually by about 8". */
export function evidenceText(e: Overlay["evidence"]): string {
  return `you ${e.median_move < 0 ? "lowered" : "raised"} it by hand in ${e.agreeing} of the last ${e.edits} such edits you kept, usually by about ${Math.abs(e.median_move)}`;
}

export class LearnedMemory {
  readonly dir: string;
  private cache: ({ stamp: string } & State) | null = null;

  constructor(dir: string) {
    this.dir = dir;
  }

  get file(): string {
    return path.join(this.dir, "learned.json");
  }

  private stamp(): string {
    try {
      const s = statSync(this.file);
      return `${s.size}:${s.mtimeMs}`;
    } catch {
      return "none";
    }
  }

  /** Those in force, oldest first; `problem` when the file is there and does not read (then none are given). */
  read(): State {
    const stamp = this.stamp();
    if (this.cache?.stamp === stamp) return this.cache;
    let found: State = { overlays: [], since: {}, problem: null };
    if (existsSync(this.file)) {
      try {
        const { overlays, since } = fileSchema.parse(JSON.parse(readFileSync(this.file, "utf8")));
        found = { overlays, since, problem: null };
      } catch (err) {
        found = { overlays: [], since: {}, problem: `${this.file} does not read as ${LEARNED_SCHEMA_ID}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}` };
      }
    }
    this.cache = { stamp, ...found };
    return this.cache;
  }

  /** Those an edit starts from (tendencies.ts applying); none when the file does not read. */
  for(about: { intent_id: string; category: string | undefined; pipeline: string }): Overlay[] {
    return applying(this.read().overlays, about);
  }

  private change(action: string, kind: { name: string; pipeline: "raw" | "rendered"; scope: Overlay["scope"] }, at: Date, next: (all: Overlay[]) => { overlays: Overlay[]; overlay: Overlay | null; record: unknown }): Decided {
    return withLock(this.dir, () => {
      this.cache = null;
      const { overlays, since, problem } = this.read();
      if (problem) throw new MemoryError("memory_unreadable", `${problem}. Nothing was changed: ask the user to repair or remove that file.`);
      const made = next(overlays);
      writeJson(this.file, { schema: LEARNED_SCHEMA_ID, overlays: made.overlays, since: { ...since, [sinceKey(kind)]: at.toISOString() } });
      this.cache = null;
      return { overlay: made.overlay, history_saved: appendHistory(this.dir, { at: at.toISOString(), action, learned: made.record }) };
    });
  }

  /** The user's yes to a proposal: it is in force from the next edit of its kind; the one it adjusts, or one of the same kind, goes out. */
  accept(p: Proposal, at: Date): Decided {
    return this.change(p.adjusts ? "adjust" : "learn", p, at, (all) => {
      const old = all.find((o) => o.id === p.adjusts?.id) ?? all.find((o) => sameKind(o, p));
      if (!old && all.length >= MAX_LEARNED) throw new MemoryError("memory_full", `The memory holds ${MAX_LEARNED} learned preferences, its limit: forget one first.`);
      let id = `l${p.id.slice(1)}`;
      for (let n = 2; all.some((o) => o.id === id); n++) id = `l${p.id.slice(1)}${n}`;
      const overlay: Overlay = { id, name: p.name, value: p.value, pipeline: p.pipeline, scope: { ...(p.scope.category !== undefined ? { category: p.scope.category } : {}), ...(p.scope.intent_id !== undefined ? { intent_id: p.scope.intent_id } : {}) }, accepted: at.toISOString(), evidence: p.evidence, ...(old ? { replaces: old.id } : {}) };
      return { overlays: [...all.filter((o) => o !== old), overlay], overlay, record: overlay };
    });
  }

  /** The user's no: nothing is learned, and the edits so far are not counted for this slider again. */
  decline(p: Proposal, at: Date): Decided {
    return this.change("decline", p, at, (all) => ({ overlays: all, overlay: null, record: { name: p.name, pipeline: p.pipeline, kind: scopeKey(p.scope), value: p.value, evidence: p.evidence } }));
  }

  /** Take one out; history.jsonl keeps it. Null: there is none of that id. */
  forget(id: string, at: Date): Decided | null {
    const gone = this.read().overlays.find((o) => o.id === id);
    if (!gone) return null;
    return this.change("unlearn", gone, at, (all) => ({ overlays: all.filter((o) => o.id !== id), overlay: gone, record: gone }));
  }
}
