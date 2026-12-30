// Learning from the user's slider corrections, at the tools (GitHub issue #482, step M2; memory\tendencies.ts,
// memory\learned.ts): what lr_review_memory shows and decides, what lr_begin_session starts from, and the proposal an
// accepted edit's result carries. The counting is the memory module's; here it gets the looks' categories and
// Lightroom's names for the sliders. Nothing is learned without the user's yes in the chat (`confirmed`).

import { MemoryError, evidenceText, kindText, proposals, useOf, type MemoryStore, type Overlay, type Proposal } from "../memory/index.js";
import { lightroomLabel } from "../params/index.js";
import type { LearnedPrior } from "../session/index.js";
import { ToolError } from "./errors.js";
import type { ToolContext, ToolOutput } from "./tools-shared.js";

/** At most this many proposals in an lr_end_session result [inference: the figure; one question at a time is what a user answers]. */
export const MAX_OFFERED = 2;

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

function categoryOf(ctx: ToolContext): (id: string) => string | undefined {
  return (id) => {
    try {
      return ctx.deps.intents?.get(id).intent.category;
    } catch {
      return undefined; // a look that is gone: its edits still count for the look itself and for every edit
    }
  };
}

/** The proposals the digest supports now; the sessions that ended since the last sweep are taken in first. */
export function openProposals(ctx: ToolContext, memory: MemoryStore): Proposal[] {
  ctx.deps.sweepMemory?.();
  const { overlays, since, problem } = memory.learned.read();
  if (problem) return [];
  return proposals(memory.digest(), { active: overlays, since }, categoryOf(ctx));
}

function proposalJson(p: Proposal): Record<string, unknown> {
  const label = lightroomLabel(p.name);
  const start = p.adjusts ? `change the learned start of ${label} from ${signed(p.adjusts.value)} to ${signed(p.value)}` : `start ${label} ${signed(p.value)} from where the look puts it`;
  const after = p.adjusts ? ", after starting from the learned offset" : "";
  return { id: p.id, slider: label, name: p.name, offset: p.value, ...(p.adjusts ? { adjusts: p.adjusts } : {}), applies_to: kindText(p), evidence: p.evidence, in_words: `In ${kindText(p)}: ${evidenceText(p.evidence)}${after}. Proposal: ${start}.` };
}

function overlayJson(memory: MemoryStore, o: Overlay, lines: ReturnType<MemoryStore["digest"]>): Record<string, unknown> {
  return { id: o.id, slider: lightroomLabel(o.name), name: o.name, offset: o.value, applies_to: kindText(o), accepted: o.accepted, evidence: o.evidence, in_words: whyText(o), since_then: useOf(lines, o) };
}

const whyText = (o: Overlay): string => `${lightroomLabel(o.name)} starts ${signed(o.value)} in ${kindText(o)}: ${evidenceText(o.evidence)}.`;

/** lr_review_memory's `learned`, `proposals` and `recorded`. */
export function learnedReview(ctx: ToolContext, memory: MemoryStore): Record<string, unknown> {
  const open = openProposals(ctx, memory);
  const lines = memory.digest();
  const { overlays, problem } = memory.learned.read();
  const accepted = lines.filter((l) => l.outcome === "accept");
  return {
    learned: overlays.map((o) => overlayJson(memory, o, lines)),
    proposals: open.map(proposalJson),
    ...(open.length > 0 ? { proposals_note: "Found in the user's own slider corrections; nothing changes until they say yes. Tell the user each one with its numbers and ask; then call lr_review_memory with accept or decline and confirmed: true." } : {}),
    recorded: {
      sessions: lines.length,
      accepted: accepted.length,
      with_user_moves: accepted.filter((l) => l.user_moves.length > 0).length,
      note: "Ended edit sessions on record (digest.jsonl). A proposal comes from a slider the user moved by hand the same way in at least 70% of the last accepted edits of one kind (at least 5 of them, at most the last 20).",
    },
    ...(problem ? { learned_problem: problem } : {}),
  };
}

const notConfirmed = (what: string) => new ToolError("NOT_CONFIRMED", `Ask the user to approve ${what} in the chat first, then call again with confirmed: true.`, false);
const historyNote = (saved: boolean): Record<string, unknown> => (saved ? {} : { history_problem: "The change was made, but its line could not be added to history.jsonl in the memory folder. Do not repeat the call." });
const CODES: Record<MemoryError["code"], string> = { memory_not_found: "MEMORY_NOT_FOUND", memory_full: "MEMORY_FULL", memory_unreadable: "MEMORY_UNREADABLE", memory_busy: "MEMORY_BUSY" };

/** lr_review_memory accept / decline: the user's answer to a proposal. */
export function decide(ctx: ToolContext, memory: MemoryStore, id: string, yes: boolean, confirmed: boolean | undefined): { json: Record<string, unknown>; log: Record<string, unknown> } {
  if (confirmed !== true) throw notConfirmed(yes ? "learning this" : "declining this");
  const p = openProposals(ctx, memory).find((x) => x.id === id);
  if (!p) throw new ToolError("MEMORY_NOT_FOUND", `There is no proposal "${id}" now (the evidence may have changed): lr_review_memory lists the current ones.`, false);
  try {
    const done = yes ? memory.learned.accept(p, ctx.now()) : memory.learned.decline(p, ctx.now());
    const note = yes
      ? `In force from the next edit of that kind: lr_begin_session names it in \`learned\`. lr_review_memory forget takes it out again.`
      : "Nothing was learned. The edits so far are not counted for this slider again, so it comes back only if the user goes on doing it.";
    return { json: { ok: true, ...(done.overlay ? { learned: overlayJson(memory, done.overlay, memory.digest()) } : { declined: proposalJson(p) }), note, folder: memory.dir, ...historyNote(done.history_saved) }, log: { [yes ? "accepted" : "declined"]: id, name: p.name, value: p.value, history_saved: done.history_saved } };
  } catch (err) {
    if (err instanceof MemoryError) throw new ToolError(CODES[err.code], err.message, err.code === "memory_busy");
    throw err;
  }
}

/** lr_review_memory forget, for a learned preference's id; null when there is none of that id. */
export function forgetLearned(ctx: ToolContext, memory: MemoryStore, id: string): { json: Record<string, unknown>; log: Record<string, unknown> } | null {
  try {
    const gone = memory.learned.forget(id, ctx.now());
    if (!gone?.overlay) return null;
    return { json: { ok: true, forgotten: overlayJson(memory, gone.overlay, memory.digest()), note: "Edits no longer start from it. history.jsonl in the memory folder keeps what was forgotten.", folder: memory.dir, ...historyNote(gone.history_saved) }, log: { forgotten: id, learned: true, history_saved: gone.history_saved } };
  } catch (err) {
    if (err instanceof MemoryError) throw new ToolError(CODES[err.code], err.message, err.code === "memory_busy");
    throw err;
  }
}

/** lr_begin_session's `learned` argument (session BeginArgs): the learned preferences for a look and a photo. */
export function learnedGiver(ctx: ToolContext): ((about: { intent_id: string; category: string | undefined; pipeline: string }) => LearnedPrior[]) | undefined {
  const memory = ctx.deps.memory;
  if (!memory) return undefined;
  return (about) => memory.learned.for(about).map((o) => ({ id: o.id, name: o.name, value: o.value, why: whyText(o) }));
}

const offered = new WeakMap<ToolContext, Set<string>>();

/**
 * After an accepted edit: the proposals that edit is part of, each offered once per engine run (lr_review_memory lists
 * them at any time). Added to the result as `memory_proposals`, in place. Never throws.
 */
export function offerProposals(ctx: ToolContext, out: ToolOutput): void {
  try {
    const memory = ctx.deps.memory;
    const sessionId = out.json["session_id"];
    if (!memory || out.json["outcome"] !== "accept" || typeof sessionId !== "string") return;
    const open = openProposals(ctx, memory);
    const line = memory.digest().find((l) => l.session_id === sessionId);
    if (!line || open.length === 0) return;
    const category = line.intent.id === "none" ? undefined : categoryOf(ctx)(line.intent.id);
    const told = offered.get(ctx) ?? new Set<string>();
    offered.set(ctx, told);
    const covers = (p: Proposal): boolean => p.pipeline === line.photo.pipeline && (p.scope.intent_id !== undefined ? p.scope.intent_id === line.intent.id : p.scope.category !== undefined ? p.scope.category === category : true);
    const mine = open.filter((p) => covers(p) && !told.has(p.id)).slice(0, MAX_OFFERED);
    if (mine.length === 0) return;
    for (const p of mine) told.add(p.id);
    out.json["memory_proposals"] = { proposals: mine.map(proposalJson), note: "The engine found this in the user's own slider corrections over their accepted edits. Tell the user, with the numbers, and ask whether to start from it from now on. After their answer call lr_review_memory with accept (or decline) set to the id and confirmed: true. Nothing changes without their yes." };
  } catch {
    // the result goes out without it
  }
}
