// The user's habits outside the edit, at the tools (GitHub issue #482, step M4; memory\habits.ts, memory\habit-store.ts):
// each import, export, look through a card and search for near-identical photos that worked is counted;
// its usual values are proposed in that call's result (`memory_proposals`), and after the user's yes they are a habit:
// lr_get_memory gives it with `arguments` to pass on when the user says "as usual", and the tools of that kind of work
// name it in `memory`. The engine counts, no model does, and nothing is a habit without the user's yes (`confirmed`).

import { MemoryError, argumentsOf, asksFor, callOf, droppedText, valuesText, workOf, type Habit, type HabitProposal, type MemoryStore } from "../memory/index.js";
import { ToolError } from "./errors.js";
import { TELL_AGAIN_MS, stagesOf } from "./memory-notes.js";
import type { ToolContext, ToolOutput } from "./tools-shared.js";

/** "your last 4 imports". */
const TIMES: Record<string, string> = { import: "imports", look_through: "looks through a card or folder", export: "exports", find_duplicates: "searches for near-identical photos" };
const USUAL: Record<string, string> = { import: "import", look_through: "look through a card or folder", export: "export", find_duplicates: "search for near-identical photos" };

const HABIT_NOTE =
  "How the user usually has this done, counted by the engine and approved by them. When the user leaves it to habit (\"as usual\", \"my usual card\"), pass `arguments` to `tool` as they are and say what you used; " +
  "what this request says wins. `ask_for` names arguments the user gives each time, differently (\"a folder in\" says where it usually is): never leave one out, look there or ask which. Tell the user a habit in the words of `in_words`, not with the template. When the photos are not copied this time, leave folder_template and name_template out too.";

const toolOf = (work: string): string | undefined => workOf(work)?.tool || undefined;

export function habitJson(h: Habit): Record<string, unknown> {
  const tool = toolOf(h.work);
  const asks = asksFor(h.values);
  return { id: h.id, work: h.work, ...(tool ? { tool, arguments: argumentsOf(h.values) } : {}), ...(asks.length > 0 ? { ask_for: asks } : {}), in_words: `Your usual ${USUAL[h.work] ?? h.work}: ${valuesText(h.work, h.values, null, new Date(h.accepted))}.`, accepted: h.accepted, evidence: h.evidence };
}

/** `old`: the habit the proposal would take the place of, so that the question names what would be dropped. */
export function habitProposalJson(p: HabitProposal, old?: Habit): Record<string, unknown> {
  const what = `In your last ${p.evidence.calls} ${TIMES[p.work] ?? p.work}: ${valuesText(p.work, p.values, p.evidence.calls, new Date(p.evidence.to))}.`;
  const dropped = old ? droppedText(p.work, old.values, p.values, new Date(p.evidence.to)) : "";
  const ask = p.replaces ? `Proposal: make this your usual ${USUAL[p.work] ?? p.work} in place of the one remembered.${dropped ? ` That one would be dropped with what it had: ${dropped}.` : ""}` : `Proposal: remember this as your usual ${USUAL[p.work] ?? p.work}, used when you say "as usual".`;
  return { id: p.id, work: p.work, values: p.values, evidence: p.evidence, ...(p.replaces ? { replaces: p.replaces } : {}), in_words: `${what} ${ask}` };
}

/** lr_review_memory's `habits`, and the habit proposals for its `proposals`. */
export function habitReview(memory: MemoryStore): { habits: Array<Record<string, unknown>>; proposals: Array<Record<string, unknown>>; problem: string | null } {
  const { habits, problem } = memory.habits.read();
  return { habits: habits.map(habitJson), proposals: memory.habits.proposals().map((p) => habitProposalJson(p, habits.find((h) => h.id === p.replaces))), problem };
}

/** lr_get_memory's `habits` and `habit_proposals`, for one kind of work or all. */
export function habitsFor(memory: MemoryStore, stage: string | undefined): Record<string, unknown> {
  const fits = (work: string): boolean => stage === undefined || stage === "any" || (workOf(work)?.stages.includes(stage) ?? false);
  const { habits: all, problem } = memory.habits.read();
  const habits = all.filter((h) => fits(h.work));
  const open = memory.habits.proposals().filter((p) => fits(p.work));
  return {
    ...(problem ? { habits_problem: `${problem}. No habit can be given until the user repairs or removes that file: ask them for what you would have taken from it.` } : {}),
    ...(habits.length > 0 ? { habits: habits.map(habitJson), habits_note: HABIT_NOTE } : {}),
    ...(open.length > 0 ? { habit_proposals: open.map((p) => habitProposalJson(p, habits.find((h) => h.id === p.replaces))), habit_proposals_note: "Counted by the engine and not yet approved by the user: not a habit. If the user left this to habit, tell them what was found in the words of `in_words` and ask whether that is what they mean; with their yes, lr_review_memory accept with confirmed: true keeps it." } : {}),
  };
}

const notConfirmed = (what: string) => new ToolError("NOT_CONFIRMED", `Ask the user to approve ${what} in the chat first, then call again with confirmed: true.`, false);
const historyNote = (saved: boolean): Record<string, unknown> => (saved ? {} : { history_problem: "The change was made, but its line could not be added to history.jsonl in the memory folder. Do not repeat the call." });
const CODES: Record<MemoryError["code"], string> = { memory_not_found: "MEMORY_NOT_FOUND", memory_full: "MEMORY_FULL", memory_unreadable: "MEMORY_UNREADABLE", memory_busy: "MEMORY_BUSY" };
function guarded<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof MemoryError) throw new ToolError(CODES[err.code], err.message, err.code === "memory_busy");
    throw err;
  }
}

type Done = { json: Record<string, unknown>; log: Record<string, unknown> };

/** lr_review_memory accept / decline for a habit proposal's id; null when no habit proposal has it. */
export function decideHabit(ctx: ToolContext, memory: MemoryStore, id: string, yes: boolean, confirmed: boolean | undefined): Done | null {
  const p = memory.habits.proposals().find((x) => x.id === id);
  if (!p) return null;
  if (confirmed !== true) throw notConfirmed(yes ? "remembering this as their usual way" : "declining this");
  const old = memory.habits.read().habits.find((h) => h.id === p.replaces);
  const done = guarded(() => (yes ? memory.habits.accept(p, ctx.now()) : memory.habits.decline(p, ctx.now())));
  const note = yes
    ? "Remembered. Tell the user in the words of `in_words`, not with a template such as {name}. lr_get_memory gives it when the user says \"as usual\", and the tools of that kind of work name it in `memory`. lr_review_memory forget takes it out again."
    : "Nothing was remembered. The calls so far are not counted again for this kind of work, so it comes back only if the user goes on working that way.";
  return { json: { ok: true, ...(done.habit ? { habit: habitJson(done.habit) } : { declined: habitProposalJson(p, old) }), note, folder: memory.dir, ...historyNote(done.history_saved) }, log: { [yes ? "accepted" : "declined"]: id, work: p.work, history_saved: done.history_saved } };
}

/** lr_review_memory forget for a habit's id; null when there is none of that id. */
export function forgetHabit(ctx: ToolContext, memory: MemoryStore, id: string): Done | null {
  const gone = guarded(() => memory.habits.forget(id, ctx.now()));
  if (!gone?.habit) return null;
  return { json: { ok: true, forgotten: habitJson(gone.habit), note: "No longer the user's usual way. history.jsonl in the memory folder keeps what was forgotten.", folder: memory.dir, ...historyNote(gone.history_saved) }, log: { forgotten: id, habit: true, history_saved: gone.history_saved } };
}

const some = (v: unknown): boolean => Array.isArray(v) && v.length > 0;
/**
 * Whether the call did its work (Greptile, PR #494): a result can come without an error and with every photo in
 * `failed`, and a search that ran out of time is called again with the same photos. Such calls are no evidence.
 */
function worked(tool: string, json: Record<string, unknown>): boolean {
  if (json["ok"] === false) return false;
  if (tool === "lr_import_photos") return some(json["imported"]) || some(json["already_in_catalog"]);
  if (tool === "lr_export_photos") return some(json["exported"]);
  if (tool === "lr_find_duplicates") return json["complete"] !== false;
  if (tool === "lr_browse_files") return !Array.isArray(json["cells"]) || some(json["cells"]);
  return true;
}

type RunState = { offered: Set<string>; told: Map<string, number> };
const states = new WeakMap<ToolContext, RunState>();
function stateOf(ctx: ToolContext): RunState {
  const s = states.get(ctx) ?? { offered: new Set<string>(), told: new Map<string, number>() };
  states.set(ctx, s);
  return s;
}

/**
 * After a tool call that worked: count it, add a proposal for its kind of work to the result as `memory_proposals`
 * (each once per engine run; lr_review_memory lists them at any time), and name the habits for the tool's kind of work
 * in `memory.habits` unless they were named within TELL_AGAIN_MS. In place. Never throws.
 */
export function noteHabits(ctx: ToolContext, def: { name: string; groups: readonly string[] }, args: Record<string, unknown> | undefined, out: ToolOutput): void {
  try {
    const memory = ctx.deps.memory;
    if (!memory || out.json["ok"] === false) return;
    const state = stateOf(ctx);
    const call = args && worked(def.name, out.json) ? callOf(def.name, args, ctx.now()) : null;
    if (call && memory.habits.record(call)) {
      const open = memory.habits.proposals().find((p) => p.work === call.work && !state.offered.has(p.id));
      if (open) {
        state.offered.add(open.id);
        out.json["memory_proposals"] = { proposals: [habitProposalJson(open, memory.habits.read().habits.find((h) => h.id === open.replaces))], note: "The engine counted how the user had this done in their last calls. Tell the user in the words of `in_words`, with the numbers, and ask whether to remember it as their usual way. After their answer call lr_review_memory with accept or decline, this id and confirmed: true. Until then nothing is remembered." };
      }
    }
    const stages = stagesOf(def.groups);
    const now = ctx.now().getTime();
    const due = memory.habits.read().habits.filter((h) => (workOf(h.work)?.stages.some((s) => (stages as string[]).includes(s)) ?? false) && now - (state.told.get(h.id) ?? -Infinity) >= TELL_AGAIN_MS);
    if (due.length === 0) return;
    for (const h of due) state.told.set(h.id, now);
    out.json["memory"] = { ...((out.json["memory"] as Record<string, unknown> | undefined) ?? {}), habits: due.map(habitJson), habits_note: HABIT_NOTE };
  } catch {
    // the result goes out without it
  }
}
