// The memory tools (GitHub issue #482, step M1): lr_remember, lr_review_memory, lr_get_memory. They read and write the
// files of the memory folder (memory\stated.ts, memory\store.ts) and never use Lightroom; `this_catalog` takes the open
// catalog's file from the plugin's hello when the bridge is connected, and is refused otherwise.

import { MemoryError, type MemoryStore, type Preference, type Scope, type Stage } from "../memory/index.js";
import { ToolError } from "./errors.js";
import { MAX_SHOWN, MemoryNotes } from "./memory-notes.js";
import { decideHabit, forgetHabit, habitReview, habitsFor, noteHabits } from "./tools-memory-habits.js";
import { decide, forgetLearned, learnedReview, offerProposals } from "./tools-memory-learned.js";
import { run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type RememberArgs = {
  text: string;
  stage: Stage;
  intent_id?: string | undefined;
  category?: string | undefined;
  pipeline?: "raw" | "rendered" | undefined;
  this_catalog?: boolean | undefined;
  replaces?: string | undefined;
  confirmed: boolean;
};
export type ReviewMemoryArgs = { forget?: string | undefined; accept?: string | undefined; decline?: string | undefined; confirmed?: boolean | undefined };
export type GetMemoryArgs = { offset?: number | undefined; stage?: Stage | undefined; intent_id?: string | undefined; category?: string | undefined; pipeline?: "raw" | "rendered" | undefined };

/** lr_get_memory's most [inference: the figure; a result of a few kilobytes]. */
export const MAX_GET = 40;

function store(ctx: ToolContext): MemoryStore {
  if (!ctx.deps.memory) throw new ToolError("MEMORY_UNAVAILABLE", "This engine was started without a memory folder.", false);
  return ctx.deps.memory;
}

const CODES: Record<MemoryError["code"], string> = { memory_not_found: "MEMORY_NOT_FOUND", memory_full: "MEMORY_FULL", memory_unreadable: "MEMORY_UNREADABLE", memory_busy: "MEMORY_BUSY" };
function guarded<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof MemoryError) throw new ToolError(CODES[err.code], err.message, err.code === "memory_busy");
    throw err;
  }
}

/** Said when the change stands and history.jsonl did not take its line. */
const historyNote = (saved: boolean): Record<string, unknown> => (saved ? {} : { history_problem: "The change was made, but its line could not be added to history.jsonl in the memory folder. Do not repeat the call." });

const notConfirmed = (what: string) => new ToolError("NOT_CONFIRMED", `Ask the user to approve ${what} in the chat first, then call again with confirmed: true.`, false);

function scopeOf(ctx: ToolContext, args: RememberArgs): Scope {
  const catalog = args.this_catalog === true ? ctx.deps.client.hello()?.catalog_path : undefined;
  if (args.this_catalog === true && !catalog) {
    throw new ToolError("BRIDGE_DISCONNECTED", "this_catalog needs the open catalog, and Lightroom is not connected (or its plugin does not name the catalog): call a Lightroom tool such as lr_get_catalog_info first, then call again.", true);
  }
  if (args.intent_id !== undefined && args.intent_id !== "none") ctx.deps.intents?.get(args.intent_id); // INTENT_NOT_FOUND: a scope that could never hold
  return {
    ...(args.intent_id !== undefined ? { intent_id: args.intent_id } : {}),
    ...(args.category !== undefined ? { category: args.category } : {}),
    ...(args.pipeline !== undefined ? { pipeline: args.pipeline } : {}),
    ...(catalog ? { catalog } : {}),
  };
}

export async function remember(ctx: ToolContext, args: RememberArgs): Promise<ToolOutput> {
  return run(ctx, "lr_remember", args, { usesBridge: false }, async () => {
    if (args.confirmed !== true) throw notConfirmed("remembering this, in these words");
    const memory = store(ctx);
    const scope = scopeOf(ctx, args);
    const saved = guarded(() => memory.stated.remember({ text: args.text, stage: args.stage, scope, replaces: args.replaces }, ctx.now()));
    const total = memory.stated.read().preferences.length;
    return { json: { ok: true, remembered: saved.preference, preferences: total, folder: memory.dir, ...historyNote(saved.history_saved) }, log: { id: saved.preference.id, stage: saved.preference.stage, replaces: args.replaces ?? null, preferences: total, history_saved: saved.history_saved } };
  });
}

export async function reviewMemory(ctx: ToolContext, args: ReviewMemoryArgs): Promise<ToolOutput> {
  return run(ctx, "lr_review_memory", args, { usesBridge: false }, async () => {
    const memory = store(ctx);
    if ([args.forget, args.accept, args.decline].filter((x) => x !== undefined).length > 1) throw new ToolError("INVALID_ARGUMENTS", "Give one of forget, accept and decline in a call.", false);
    const answer = args.accept ?? args.decline; // a habit proposal's id first (step M4); else a learned one's
    if (answer !== undefined) return decideHabit(ctx, memory, answer, args.accept !== undefined, args.confirmed) ?? decide(ctx, memory, answer, args.accept !== undefined, args.confirmed);
    if (args.forget !== undefined) {
      if (args.confirmed !== true) throw notConfirmed("forgetting this preference");
      const id = args.forget;
      const learned = forgetLearned(ctx, memory, id) ?? forgetHabit(ctx, memory, id); // a learned preference's or a habit's id first; else a stated one's
      if (learned) return learned;
      const gone = guarded(() => memory.stated.forget(id, ctx.now()));
      return { json: { ok: true, forgotten: gone.preference, preferences: memory.stated.read().preferences.length, ...(gone.history_saved ? { note: "history.jsonl in the memory folder keeps what was forgotten." } : historyNote(false)), folder: memory.dir }, log: { forgotten: gone.preference.id, history_saved: gone.history_saved } };
    }
    const { preferences, problem } = memory.stated.read();
    const learned = learnedReview(ctx, memory); // sweeps first: else the sessions that ended since the last sweep are missing, as right after a restart
    const usual = habitReview(memory);
    const proposals = [...(learned["proposals"] as unknown[]), ...usual.proposals];
    const note = usual.proposals.length > 0 ? { proposals_note: "Found by counting: the user's own slider corrections, and how they had imports, exports, looks through a card and searches for near-identical photos done. Nothing changes until they say yes. Tell the user each one in the words of `in_words` and ask; then call lr_review_memory with accept or decline and confirmed: true." } : {};
    return { json: { ok: true, preferences, ...learned, habits: usual.habits, proposals, ...note, folder: memory.dir, ...(problem ? { problem } : {}), ...(usual.problem ? { habits_problem: usual.problem } : {}) }, log: { preferences: preferences.length, learned: (learned["learned"] as unknown[]).length, habits: usual.habits.length, proposals: proposals.length, ...(problem ? { problem } : {}) } };
  });
}

export async function getMemory(ctx: ToolContext, args: GetMemoryArgs): Promise<ToolOutput> {
  return run(ctx, "lr_get_memory", args, { usesBridge: false }, async () => {
    const memory = store(ctx);
    const { preferences, problem } = memory.stated.read();
    const narrowed = args.intent_id !== undefined || args.category !== undefined || args.pipeline !== undefined;
    const catalog = ctx.deps.client.hello()?.catalog_path;
    const held: Preference[] = preferences
      .filter((p) => args.stage === undefined || p.stage === "any" || p.stage === args.stage)
      .filter((p) => p.scope.catalog === undefined || (catalog !== undefined && p.scope.catalog.toLowerCase() === catalog.toLowerCase()))
      .filter((p) => !narrowed || ((p.scope.intent_id ?? args.intent_id) === args.intent_id && (p.scope.category ?? args.category) === args.category && (p.scope.pipeline ?? args.pipeline) === args.pipeline))
      .reverse();
    const from = args.offset ?? 0;
    const page = held.slice(from, from + MAX_GET);
    const more = held.length - from - page.length;
    return { json: { ok: true, preferences: page, total: held.length, ...(more > 0 ? { more, next_offset: from + page.length } : {}), ...(from === 0 && !narrowed ? habitsFor(memory, args.stage) : {}), shown_in_results: MAX_SHOWN, ...(problem ? { problem } : {}) }, log: { preferences: page.length, offset: from } };
  });
}

const notesOf = new WeakMap<ToolContext, MemoryNotes>();

/** The look and the file of a session that just began, from its result, for the preferences limited to them. */
function sessionLook(ctx: ToolContext, json: Record<string, unknown>): { intent_id?: string; category?: string; pipeline?: string } {
  const id = (json["intent"] as { id?: unknown } | undefined)?.id;
  const pipeline = (json["target"] as { pipeline?: unknown } | undefined)?.pipeline;
  const category = typeof id === "string" && id !== "none" ? ctx.deps.intents?.get(id).intent.category : undefined;
  return { ...(typeof id === "string" ? { intent_id: id } : {}), ...(category ? { category } : {}), ...(typeof pipeline === "string" ? { pipeline } : {}) };
}

/** The user's stated preferences a tool's result carries (memory-notes.ts): added as `memory`, in place; with `args`, the call is counted for the user's habits (tools-memory-habits.ts). Never throws: a result never depends on the memory. */
export function addMemory(ctx: ToolContext, def: { name: string; groups: readonly string[] }, out: ToolOutput, args?: Record<string, unknown>): ToolOutput {
  try {
    const store = ctx.deps.memory;
    if (!store || out.json["ok"] === false) return out;
    const notes = notesOf.get(ctx) ?? new MemoryNotes(store);
    notesOf.set(ctx, notes);
    const catalog = ctx.deps.client.hello()?.catalog_path;
    const memory = def.name === "lr_begin_session" ? notes.forSession({ ...sessionLook(ctx, out.json), catalog }, ctx.now()) : notes.forTool(def.name, def.groups, catalog, ctx.now());
    if (memory) out.json["memory"] = memory;
    if (def.name === "lr_end_session") offerProposals(ctx, out);
    noteHabits(ctx, def, args, out);
  } catch {
    // the result goes out without it
  }
  return out;
}
