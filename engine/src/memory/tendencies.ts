// What the photographer keeps doing to the AI's edits (GitHub issue #482, step M2 [stated: Jim, 2026-12-30, "Hold it, build
// the learning first": "I build learning from your slider corrections"]). Code counts the digest (digest.ts); no model
// writes or reads a summary. The evidence is the slider the user moved in Lightroom during an accepted edit, from the
// value the engine had last written to the one they left (session\user-moves.ts): the AI set it, the user corrected it.
//
// A tendency is a slider moved the same way in most accepted edits of one kind (`Scope`: every edit, a category of looks,
// or one look, "none" being the edits without a look; raw and rendered files apart, since their sliders do not mean the
// same). It becomes a proposal, which changes nothing until the user says yes (learned.ts). The kind proposed is the
// narrowest the evidence covers: a category only when the edits that show it used two looks of it or more, every edit
// only when they span two categories or more (a look without a category, and "no look", each count as one) [stated by
// the Lightroom run of PR #493, 2026-12-30: five portrait edits were proposed for every raw edit].
//
// An edit counts only when its engine could record a hand on a slider (issue #379): a line of an older engine has no
// moves whatever the user did, and would count as "not corrected" (same run: 253 such sessions). The first version
// number that has it is MOVES_SINCE [inference: #379 merged on 2026-12-28 under 1.10.0, the version before; 1.11.0 is
// the first with a number of its own]; a line that holds a move proves it of its build. The figures below are starting values [inference: none is
// measured yet; issue #482's plan names them].
//
// Feedback: an edit that started from a learned preference shows what is still missing, not the whole habit. So the
// edits with a preference in force for a slider are counted apart, and a tendency among them proposes to adjust that
// preference; edits from before the last decision on a slider for a kind (`since`) are not counted again for that kind
// or a kind within it. A decision reaches no further: a no for one look leaves the same slider's corrections under other
// looks to be counted [stated by the second Lightroom run of PR #493, 2026-12-30: a no to Vibrance for the portrait look
// discarded the landscape corrections].

import { createHash } from "node:crypto";
import type { DigestLine } from "./digest.js";

/** At least this many accepted edits of the kind, of which the last WINDOW are counted. */
export const MIN_EDITS = 5;
export const WINDOW = 20;
/** The slider was moved one way in at least this share of them. */
export const MIN_SHARE = 0.7;
/** The offset is this share of the median move: a start nearer to the user's taste, not a jump to it. */
export const OFFSET_SHARE = 0.5;

export const MOVES_SINCE = [1, 11, 0] as const;
/** Whether the engine that wrote the line could record a slider moved by hand. A version that is no number (a dev build) counts. */
export function recordsMoves(line: Pick<DigestLine, "engine" | "user_moves">): boolean {
  if (line.user_moves.length > 0) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(line.engine);
  if (!m) return true;
  for (const [i, least] of MOVES_SINCE.entries()) {
    const part = Number(m[i + 1]);
    if (part !== least) return part > least;
  }
  return true;
}

export type Pipeline = "raw" | "rendered";
/** Neither: every edit. `category`: the looks of one category. `intent_id`: one look. */
export type Scope = { category?: string | undefined; intent_id?: string | undefined };
export type Evidence = { edits: number; agreeing: number; median_move: number; from: string; to: string };
/** A learned preference in force, as far as counting needs it (learned.ts Overlay). */
export type Active = { id: string; name: string; value: number; pipeline: Pipeline; scope: Scope };
export type Proposal = {
  id: string;
  name: string;
  pipeline: Pipeline;
  scope: Scope;
  /** The offset the edits of this kind would start from. */
  value: number;
  /** With `adjusts`: the learned preference this one would take the place of, and its offset now. */
  adjusts?: { id: string; value: number };
  evidence: Evidence;
};

export const scopeKey = (s: Scope): string => (s.intent_id !== undefined ? `look:${s.intent_id}` : s.category !== undefined ? `category:${s.category}` : "all");
/** Wider first: all, category, look. */
const width = (s: Scope): number => (s.intent_id !== undefined ? 2 : s.category !== undefined ? 1 : 0);
export const sameKind = (a: { name: string; pipeline: Pipeline; scope: Scope }, b: { name: string; pipeline: Pipeline; scope: Scope }): boolean => a.name === b.name && a.pipeline === b.pipeline && scopeKey(a.scope) === scopeKey(b.scope);

/** Whole numbers from 2 on, else two decimals (Exposure moves in hundredths); pass 0 rounds to the slider's own step. */
export const rounded = (x: number): number => (Math.abs(x) >= 2 ? Math.round(x) : Math.round(x * 100) / 100);

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 === 1 ? (v[mid] ?? 0) : ((v[mid - 1] ?? 0) + (v[mid] ?? 0)) / 2;
}

/** The photo the edit kept: the master, or the picked copy. A line of step M0 names no photo with a move, so only its Converge edits count. */
function netMoves(line: DigestLine): Map<string, number> {
  const kept = line.picked ?? "master";
  const first = new Map<string, number>();
  const last = new Map<string, number>();
  for (const m of line.user_moves) {
    if (typeof m.before !== "number" || typeof m.after !== "number") continue;
    if (m.target === undefined ? line.mode !== "converge" : m.target !== kept) continue;
    if (!first.has(m.name)) first.set(m.name, m.before);
    last.set(m.name, m.after);
  }
  const net = new Map<string, number>();
  for (const [name, before] of first) net.set(name, (last.get(name) ?? before) - before);
  return net;
}

type Edit = { line: DigestLine; pipeline: Pipeline; category: string | undefined; net: Map<string, number> };

function inScope(e: Edit, scope: Scope): boolean {
  if (scope.intent_id !== undefined) return e.line.intent.id === scope.intent_id;
  if (scope.category !== undefined) return e.category === scope.category;
  return true;
}

/** The looks, or the categories, among `edits`: what a wider kind must span (header). */
function spans(edits: Edit[], scope: Scope): number {
  if (scope.intent_id !== undefined) return 2;
  return new Set(edits.map((e) => (scope.category !== undefined ? e.line.intent.id : (e.category ?? `look:${e.line.intent.id}`)))).size;
}

/** The tendency of one slider among `edits` (oldest first), or null. */
function tendency(edits: Edit[], name: string, scope: Scope | null): { change: number; evidence: Evidence } | null {
  const counted = edits.slice(-WINDOW);
  if (counted.length < MIN_EDITS) return null;
  const moves = counted.map((e) => e.net.get(name) ?? 0);
  for (const sign of [1, -1]) {
    const agreeing = moves.filter((d) => Math.sign(d) === sign);
    if (agreeing.length / counted.length < MIN_SHARE) continue;
    if (scope && spans(counted.filter((_, i) => Math.sign(moves[i] ?? 0) === sign), scope) < 2) return null;
    const mid = median(agreeing);
    const change = rounded(mid * OFFSET_SHARE);
    if (change === 0) return null;
    return { change, evidence: { edits: counted.length, agreeing: agreeing.length, median_move: rounded(mid), from: counted[0]?.line.ended ?? "", to: counted.at(-1)?.line.ended ?? "" } };
  }
  return null;
}

export type Counted = { active: readonly Active[]; /** Per slider and kind (sinceKey): edits that ended before this are not counted again for that kind or one within it. */ since: Readonly<Record<string, string>> };

/** The key of a decision in `since`: "raw|look:x|vibrance". */
export const sinceKey = (k: { name: string; pipeline: Pipeline; scope: Scope }): string => `${k.pipeline}|${scopeKey(k.scope)}|${k.name}`;

/** The latest decision that reaches a kind: one on the kind itself, or on a kind that holds it (every edit; the look's category). */
function decidedAt(since: Readonly<Record<string, string>>, k: { name: string; pipeline: Pipeline; scope: Scope }, categoryOf: (intentId: string) => string | undefined): string {
  const category = k.scope.category ?? (k.scope.intent_id !== undefined && k.scope.intent_id !== "none" ? categoryOf(k.scope.intent_id) : undefined);
  const holding: Scope[] = [k.scope, {}, ...(category !== undefined ? [{ category }] : [])];
  return holding.map((scope) => since[sinceKey({ ...k, scope })] ?? "").reduce((a, b) => (a > b ? a : b), "");
}

/**
 * The proposals the digest supports now, widest kind first. `categoryOf`: a look's category (the library's; a line does
 * not carry it), undefined when the look is gone. Of two new proposals for one slider in one direction, the wider stays.
 */
export function proposals(lines: readonly DigestLine[], state: Counted, categoryOf: (intentId: string) => string | undefined): Proposal[] {
  const edits: Edit[] = lines
    .filter((l) => l.outcome === "accept" && (l.photo.pipeline === "raw" || l.photo.pipeline === "rendered") && recordsMoves(l))
    .map((line) => ({ line, pipeline: line.photo.pipeline as Pipeline, category: line.intent.id === "none" ? undefined : categoryOf(line.intent.id), net: netMoves(line) }))
    .sort((a, b) => a.line.ended.localeCompare(b.line.ended));
  const out: Proposal[] = [];
  for (const pipeline of ["raw", "rendered"] as const) {
    const ofPipeline = edits.filter((e) => e.pipeline === pipeline);
    const scopes: Scope[] = [{}, ...[...new Set(ofPipeline.flatMap((e) => e.category ?? []))].sort().map((category) => ({ category })), ...[...new Set(ofPipeline.map((e) => e.line.intent.id))].sort().map((intent_id) => ({ intent_id }))];
    const names = [...new Set(ofPipeline.flatMap((e) => [...e.net.keys()]))].sort();
    for (const scope of scopes) {
      const ofScope = ofPipeline.filter((e) => inScope(e, scope));
      for (const name of names) {
        const base = state.active.find((a) => sameKind(a, { name, pipeline, scope }));
        const since = decidedAt(state.since, { name, pipeline, scope }, categoryOf);
        const cohort = ofScope.filter((e) => {
          const started = e.line.learned?.find((l) => l.name === name);
          // `since` for both: a declined adjustment must not come back from the same edits (Greptile, PR #493).
          return e.line.ended > since && (base ? started?.id === base.id : started === undefined);
        });
        const found = tendency(cohort, name, base ? null : scope); // a learned preference's kind is settled
        if (!found) continue;
        const value = rounded((base?.value ?? 0) + found.change);
        const id = `p${createHash("sha1").update(`${pipeline}|${scopeKey(scope)}|${name}|${base?.id ?? ""}|${value}`).digest("hex").slice(0, 5)}`;
        out.push({ id, name, pipeline, scope, value, ...(base ? { adjusts: { id: base.id, value: base.value } } : {}), evidence: found.evidence });
      }
    }
  }
  // The wider one must cover the narrower: a category covers a look of that category only (Greptile, PR #493).
  const covers = (q: Scope, p: Scope): boolean => width(q) < width(p) && (q.category === undefined || q.category === (p.category ?? (p.intent_id !== undefined ? categoryOf(p.intent_id) : undefined)));
  const narrower = (p: Proposal): boolean => !p.adjusts && out.some((q) => q !== p && !q.adjusts && q.name === p.name && q.pipeline === p.pipeline && Math.sign(q.value) === Math.sign(p.value) && covers(q.scope, p.scope));
  return out.filter((p) => !narrower(p)).sort((a, b) => width(a.scope) - width(b.scope) || a.name.localeCompare(b.name));
}

/** The learned preferences an edit starts from: those of its pipeline whose kind covers it, the narrowest per slider. */
export function applying<T extends Active>(active: readonly T[], about: { intent_id: string; category: string | undefined; pipeline: string }): T[] {
  const covers = (a: T): boolean => a.pipeline === about.pipeline && (a.scope.intent_id !== undefined ? a.scope.intent_id === about.intent_id : a.scope.category !== undefined ? a.scope.category === about.category : true);
  const best = new Map<string, T>();
  for (const a of active.filter(covers)) {
    const was = best.get(a.name);
    if (!was || width(a.scope) > width(was.scope)) best.set(a.name, a);
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** How a learned preference fared since it was accepted: the edits that started from it, and how often the user still moved that slider. */
export function useOf(lines: readonly DigestLine[], overlay: { id: string; name: string }): { edits: number; moved_up: number; moved_down: number } {
  const used = lines.filter((l) => l.outcome === "accept" && l.learned?.some((x) => x.id === overlay.id && x.name === overlay.name));
  const moves = used.map((l) => netMoves(l).get(overlay.name) ?? 0);
  return { edits: used.length, moved_up: moves.filter((d) => d > 0).length, moved_down: moves.filter((d) => d < 0).length };
}
