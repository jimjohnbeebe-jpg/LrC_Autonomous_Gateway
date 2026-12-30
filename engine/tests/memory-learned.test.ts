// Learning from the user's slider corrections (issue #482, step M2): src/memory/tendencies.ts and learned.ts, the edit
// that starts from a learned preference (src/session/learned.ts) and lr_review_memory's accept, decline and forget
// (src/mcp/tools-memory-learned.ts), against the simulated Lightroom.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { DIGEST_SCHEMA_ID, MIN_EDITS, MemoryStore, proposals, recordsMoves, sinceKey, useOf, type DigestLine, type Overlay, type Proposal } from "../src/memory/index.js";
import { toToolError } from "../src/mcp/errors.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { installDevelop } from "./helpers/develop-sim.js";
import { client, clean, intent, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

type Move = [name: string, before: number, after: number];
let n = 0;
/** A digest line of an accepted Converge edit of a raw file, with the sliders the user moved. */
function line(moves: Move[], extra: Partial<DigestLine> = {}): DigestLine {
  n++;
  const ended = new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString();
  return { schema: DIGEST_SCHEMA_ID, file: `f${n}`, session_id: `s${n}`, started: ended, ended, outcome: "accept", ended_by: null, engine: "test", lightroom: null, client: null, model: null, intent: { id: "portrait_a", source: "user" }, mode: "converge", tone_mode: null, photo: { uuid: "u", pipeline: "raw", camera_profile: null, process_version: "6" }, passes: {}, changed: null, user_moves: moves.map(([name, before, after]) => ({ name, before, after, target: "master" })), picked: null, clamped: {}, refused: {}, guardrail: {}, result: null, overlays: [], ...extra };
}
const none = { active: [], since: {} };
const ALL = sinceKey({ name: "vibrance", pipeline: "raw", scope: {} });
const categoryOf = (id: string): string | undefined => ({ portrait_a: "portrait", portrait_b: "portrait", land: "landscape" })[id];
const lower = (by: number): Move[] => [["vibrance", 20, 20 - by]];

describe("proposals", () => {
  it("needs enough accepted edits with the slider moved one way, and offers half the median move for the widest kind", () => {
    const four = [lower(8), lower(10), lower(6), lower(8)].map((m) => line(m));
    expect(proposals(four, none, categoryOf)).toEqual([]);
    const five = [...four, line(lower(12))];
    expect(five).toHaveLength(MIN_EDITS);
    const [p, ...rest] = proposals(five, none, categoryOf);
    expect(rest).toEqual([]); // one look only: neither its category nor every edit is offered
    expect(p).toMatchObject({ name: "vibrance", pipeline: "raw", scope: { intent_id: "portrait_a" }, value: -4, evidence: { edits: 5, agreeing: 5, median_move: -8 } });
    expect(p?.adjusts).toBeUndefined();
  });

  it("does not count a revert, a move back to where it was, or a slider moved both ways", () => {
    const mixed = [line(lower(8)), line(lower(8)), line(lower(8)), line([["vibrance", 20, 30]]), line([["vibrance", 20, 28]]), line(lower(8), { outcome: "revert" }), line([["vibrance", 20, 5], ["vibrance", 5, 20]])];
    expect(proposals(mixed, none, categoryOf)).toEqual([]); // 3 down of 6 accepted
  });

  it("proposes the narrowest kind the edits cover: one look, a category shown by two looks, every edit shown by two categories", () => {
    const as = (id: string, moves: Move[]) => line(moves, { intent: { id, source: id === "none" ? "none" : "user" } });
    const portraits = [1, 2, 3, 4, 5].map(() => line(lower(8)));
    const landscapes = [1, 2, 3, 4, 5].map(() => as("land", []));
    expect(proposals([...portraits, ...landscapes], none, categoryOf).map((p) => p.scope)).toEqual([{ intent_id: "portrait_a" }]);
    const both = [...portraits.slice(0, 3), ...[1, 2, 3].map(() => as("portrait_b", lower(8)))];
    expect(proposals([...both, ...landscapes], none, categoryOf).map((p) => p.scope)).toEqual([{ category: "portrait" }]);
    expect(proposals([...portraits, ...landscapes.map(() => as("land", lower(6)))], none, categoryOf).map((p) => p.scope)).toEqual([{}]);
    expect(proposals([1, 2, 3, 4, 5].map(() => as("none", lower(8))), none, categoryOf).map((p) => p.scope)).toEqual([{ intent_id: "none" }]);
    expect(proposals([...portraits.slice(0, 3), ...[1, 2, 3].map(() => as("none", lower(8)))], none, categoryOf).map((p) => p.scope)).toEqual([{}]);
    expect(proposals(portraits.map((l) => ({ ...l, photo: { ...l.photo, pipeline: "rendered" } })), none, categoryOf).map((p) => p.pipeline)).toEqual(["rendered"]);
  });

  it("leaves out the edits of an engine that could not record a move, unless the line holds one", () => {
    const old = (moves: Move[]) => line(moves, { engine: "1.10.0" });
    const five = [1, 2, 3, 4, 5].map(() => line(lower(8), { engine: "1.11.0" }));
    expect(proposals([...[...Array(20)].map(() => old([])), ...five], none, categoryOf)).toHaveLength(1);
    expect(proposals([...[...Array(20)].map(() => line([], { engine: "1.11.0" })), ...five.slice(0, 4), line(lower(8), { engine: "1.11.0" })], none, categoryOf)).toEqual([]);
    expect(proposals([1, 2, 3, 4, 5].map(() => old(lower(8))), none, categoryOf)).toHaveLength(1);
    expect([recordsMoves(old([])), recordsMoves(line([], { engine: "1.11.0" })), recordsMoves(line([], { engine: "2.0.0" })), recordsMoves(line([], { engine: "test" }))]).toEqual([false, true, true, true]);
  });

  it("keeps a look's proposal beside a wider one that does not cover it", () => {
    const portraits = [...[1, 2, 3].map(() => line(lower(8))), ...[1, 2, 3].map(() => line(lower(8), { intent: { id: "portrait_b", source: "user" } }))];
    const land = [1, 2, 3, 4, 5].map(() => line(lower(6), { intent: { id: "land", source: "user" } }));
    const otherLand = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(() => line([], { intent: { id: "land_b", source: "user" } }));
    const cat = (id: string): string | undefined => (id === "land_b" ? "landscape" : categoryOf(id));
    expect(proposals([...portraits, ...land, ...otherLand], none, cat).map((p) => p.scope)).toEqual([{ category: "portrait" }, { intent_id: "land" }]);
  });

  it("counts a Variants edit by the copy the user kept, and a line of step M0 only in Converge mode", () => {
    const onB = (target: string): DigestLine => ({ ...line([]), mode: "variants", picked: "B", user_moves: [{ name: "vibrance", before: 20, after: 12, target }] });
    expect(proposals([1, 2, 3, 4, 5].map(() => onB("B")), none, categoryOf)).toHaveLength(1);
    expect(proposals([1, 2, 3, 4, 5].map(() => onB("A")), none, categoryOf)).toEqual([]);
    const old = (mode: "converge" | "variants"): DigestLine => { const { picked: _p, ...l } = line([]); return { ...l, mode, user_moves: [{ name: "vibrance", before: 20, after: 12 }] }; };
    expect(proposals([1, 2, 3, 4, 5].map(() => old("converge")), none, categoryOf)).toHaveLength(1);
    expect(proposals([1, 2, 3, 4, 5].map(() => old("variants")), none, categoryOf)).toEqual([]);
  });

  it("a decision reaches its own kind and the kinds within it, no further", () => {
    const land = (moves: Move[]) => line(moves, { intent: { id: "land", source: "user" } });
    const edits = [...[1, 2, 3, 4, 5].map(() => line(lower(8))), ...[1, 2, 3, 4, 5].map(() => land(lower(6))), ...[1, 2, 3, 4, 5].map(() => line([], { intent: { id: "other", source: "user" } })), ...[1, 2, 3, 4, 5].map(() => line([], { intent: { id: "other", source: "user" } }))];
    const at = new Date(Date.UTC(2026, 11, 1)).toISOString();
    const key = (scope: Proposal["scope"]) => sinceKey({ name: "vibrance", pipeline: "raw", scope });
    const scopes = (since: Record<string, string>) => proposals(edits, { active: [], since }, categoryOf).map((p) => p.scope);
    expect(scopes({})).toEqual([{ intent_id: "land" }, { intent_id: "portrait_a" }]);
    expect(scopes({ [key({ intent_id: "portrait_a" })]: at })).toEqual([{ intent_id: "land" }]); // a no for the portrait look
    expect(scopes({ [key({ category: "portrait" })]: at })).toEqual([{ intent_id: "land" }]); // a decision on the category holds its looks
    expect(scopes({ [key({})]: at })).toEqual([]); // one on every edit holds all
    expect(scopes({ [sinceKey({ name: "vibrance", pipeline: "rendered", scope: {} })]: at })).toHaveLength(2);
    expect(scopes({ [sinceKey({ name: "contrast", pipeline: "raw", scope: {} })]: at })).toHaveLength(2);
  });

  it("leaves out the edits from before the last decision, and counts the edits that started from a preference apart", () => {
    const before = [1, 2, 3, 4, 5].map(() => line(lower(8)));
    const decided = new Date(Date.UTC(2026, 10, 2)).toISOString();
    expect(proposals(before, { active: [], since: { [ALL]: decided } }, categoryOf)).toEqual([]);
    const active: Overlay = { id: "l1", name: "vibrance", value: -4, pipeline: "raw", scope: {}, accepted: decided, evidence: { edits: 5, agreeing: 5, median_move: -8, from: "", to: "" } };
    const started = { overlays: ["l1"], learned: [{ id: "l1", name: "vibrance", value: -4 }] };
    const after = (l: DigestLine, i: number): DigestLine => ({ ...l, ended: new Date(Date.UTC(2026, 10, 3, 0, i)).toISOString() });
    const still = [1, 2, 3, 4, 5].map((i) => after(line([["vibrance", 16, 12]], started), i));
    const [p] = proposals([...before, ...still], { active: [active], since: { [ALL]: decided } }, categoryOf);
    expect(p).toMatchObject({ value: -6, adjusts: { id: "l1", value: -4 }, evidence: { edits: 5, median_move: -4 } });
    expect(useOf([...before, ...still], active)).toEqual({ edits: 5, moved_up: 0, moved_down: 5 });
    const later = new Date(Date.UTC(2026, 11, 1)).toISOString(); // the adjustment was declined: the same edits do not bring it back
    expect(proposals([...before, ...still], { active: [active], since: { [ALL]: later } }, categoryOf)).toEqual([]);
    const settled = [1, 2, 3, 4, 5].map((i) => after(line([], started), i));
    expect(proposals([...before, ...settled], { active: [active], since: { [ALL]: decided } }, categoryOf)).toEqual([]);
  });
});

describe("learning in an edit", () => {
  let store: MemoryStore;
  let tools: Tools;
  let clock: Date;
  beforeEach(() => {
    clock = new Date("2026-12-30T12:00:00Z");
    store = new MemoryStore(path.join(tmp, "memory"));
    tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, memory: store, sweepMemory: () => void store.sweep(logDir), now: () => clock, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
    intent("portrait_a", { category: "portrait", priors: { vibrance: 10 } });
  });
  const writeLearned = (o: Overlay): void => {
    mkdirSync(store.dir, { recursive: true });
    writeFileSync(store.learned.file, JSON.stringify({ schema: "lrc-avg/memory-learned/1", overlays: [o], since: {} }));
  };
  const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);
  const END = { name: "lr_end_session", groups: ["develop"] };

  /** One accepted edit in which the user pulls Vibrance down by `by` after the AI's pass; the lr_end_session result as the server sends it. */
  async function edit(by: number, intentId: string | null = "portrait_a"): Promise<{ begin: Record<string, unknown>; end: Record<string, unknown> }> {
    clean();
    lr.settings["Vibrance"] = 0;
    clock = new Date(clock.getTime() + 60_000);
    const begin = (await tools.beginSession({ max_passes: 4, ...(intentId ? { intent_id: intentId } : {}), return_image: "none" })).json;
    const session_id = begin["session_id"] as string;
    await tools.step({ session_id, settings: { vibrance: 6 }, rationale: "more colour", return_image: "none" });
    lr.settings["Vibrance"] = Number(lr.settings["Vibrance"]) - by;
    await tools.step({ session_id, settings: { contrast: 2 }, rationale: "a touch", return_image: "none" });
    const end = tools.addMemory(END, await tools.endSession({ session_id, outcome: "accept" })).json;
    return { begin, end };
  }
  const review = async (args: Record<string, unknown> = {}) => (await tools.reviewMemory(args)).json;
  const offered = (json: Record<string, unknown>) => (json["memory_proposals"] as { proposals: Array<{ id: string; in_words: string; offset: number }> } | undefined)?.proposals;

  it("offers what it found after the edit that completes it, once, and learns it only on the user's yes", async () => {
    for (let i = 0; i < MIN_EDITS - 1; i++) expect(offered((await edit(8)).end)).toBeUndefined();
    const fifth = await edit(8);
    const [p] = offered(fifth.end) ?? [];
    expect(p).toMatchObject({ offset: -4, slider: "Vibrance", applies_to: 'your raw edits with the look "portrait_a"' });
    expect(p?.in_words).toBe('In your raw edits with the look "portrait_a", you lowered Vibrance by hand in 5 of the last 5 such edits you kept, usually by about 8. Proposal: start Vibrance 4 lower than the look does, so +6 instead of +10.');
    expect(offered((await edit(8)).end)).toBeUndefined(); // lr_review_memory still lists it
    const listed = await review();
    expect((listed["proposals"] as Proposal[]).map((x) => x.id)).toHaveLength(1);
    expect(listed["learned"]).toEqual([]);
    const id = (listed["proposals"] as Proposal[])[0]!.id;
    expect(await codeOf(tools.reviewMemory({ accept: id }))).toBe("NOT_CONFIRMED");
    expect(await codeOf(tools.reviewMemory({ accept: "p00000", confirmed: true }))).toBe("MEMORY_NOT_FOUND");
    expect(await codeOf(tools.reviewMemory({ accept: id, decline: id, confirmed: true }))).toBe("INVALID_ARGUMENTS");
    expect(store.learned.read().overlays).toEqual([]);
    const accepted = await review({ accept: id, confirmed: true });
    expect(accepted["learned"]).toMatchObject({ slider: "Vibrance", offset: -4, applies_to: 'your raw edits with the look "portrait_a"' });
    expect(String((accepted["learned"] as { in_words: string }).in_words)).toContain("Vibrance starts 4 lower than the look does, so +6 instead of +10: you lowered it by hand");
    expect((await review())["proposals"]).toEqual([]);
    expect(readFileSync(path.join(store.dir, "history.jsonl"), "utf8")).toContain('"action":"learn"');
  });

  it("starts the next edit of that kind from it, says so, and records it with the edit", async () => {
    for (let i = 0; i < MIN_EDITS; i++) await edit(8);
    const id = ((await review())["proposals"] as Proposal[])[0]!.id;
    await review({ accept: id, confirmed: true });
    lr.settings["Vibrance"] = 0;
    const dry = (await tools.beginSession({ intent_id: "portrait_a", dry_run: true })).json;
    expect((dry["pass0"] as { changes: Record<string, unknown> }).changes["vibrance"]).toBe(6); // the look's +10 and the learned -4
    const next = await edit(0);
    expect(next.begin["learned"]).toMatchObject([{ name: "vibrance", label: "Vibrance", offset: -4 }]);
    expect(next.begin["pass0_applied"]).toMatchObject([{ name: "vibrance", before: 0, after: 6 }]);
    expect(String(next.begin["learned_note"])).toContain("do not edit it back");
    const last = store.digest().at(-1);
    expect(last?.overlays).toHaveLength(1);
    expect(last?.learned).toMatchObject([{ name: "vibrance", value: -4 }]);
    const since = ((await review())["learned"] as Array<{ since_then: unknown }>)[0]?.since_then;
    expect(since).toEqual({ edits: 1, moved_up: 0, moved_down: 0 });
  });

  it("is not in force where Auto Tone sets the slider, and the edit does not record it", async () => {
    intent("portrait_a", { category: "portrait", priors: { exposure: 0.1 } });
    writeLearned({ id: "l1", name: "exposure", value: 0.2, pipeline: "raw", scope: {}, accepted: "", evidence: { edits: 5, agreeing: 5, median_move: 0.4, from: "", to: "" } });
    const set = (await tools.beginSession({ intent_id: "portrait_a", dry_run: true })).json;
    expect(set["learned"]).toHaveLength(1);
    const auto = (await tools.beginSession({ intent_id: "portrait_a", tone_mode: "auto", dry_run: true })).json;
    expect(auto["learned"]).toBeUndefined();
    installDevelop(plugin, lr);
    clean();
    const begun = (await tools.beginSession({ intent_id: "portrait_a", tone_mode: "auto", return_image: "none" })).json;
    expect(begun["learned"]).toBeUndefined();
    await tools.endSession({ session_id: begun["session_id"] as string, outcome: "accept" });
    store.sweep(logDir);
    expect(store.digest().at(-1)).toMatchObject({ overlays: [] });
    expect(store.digest().at(-1)?.learned).toBeUndefined();
  });

  it("with no look writes nothing at pass 0 and tells the AI to aim for it", async () => {
    for (let i = 0; i < MIN_EDITS; i++) await edit(8, null);
    const [p] = (await review())["proposals"] as Array<Proposal & { applies_to: string; in_words: string }>;
    expect(p).toMatchObject({ applies_to: "your raw edits without a look" });
    expect(p?.in_words).toContain("Proposal: set Vibrance 4 lower than you otherwise would.");
    await review({ accept: p!.id, confirmed: true });
    expect((await edit(0)).begin["learned"]).toBeUndefined(); // an edit with a look is another kind
    const { begin } = await edit(0, null);
    expect(begin["pass0_applied"]).toEqual([]);
    expect(begin["learned"]).toHaveLength(1);
    expect(String(begin["learned_note"])).toContain("aim for these yourself");
  });

  it("a declined proposal comes back only when the user goes on doing it; a forgotten preference is out", async () => {
    for (let i = 0; i < MIN_EDITS; i++) await edit(8);
    const id = ((await review())["proposals"] as Proposal[])[0]!.id;
    expect((await review({ decline: id, confirmed: true }))["declined"]).toMatchObject({ id });
    await edit(8);
    expect((await review())["proposals"]).toEqual([]);
    for (let i = 0; i < MIN_EDITS - 1; i++) await edit(8);
    const again = ((await review())["proposals"] as Proposal[])[0]!.id;
    const learnedId = ((await review({ accept: again, confirmed: true }))["learned"] as { id: string }).id;
    expect(await codeOf(tools.reviewMemory({ forget: learnedId }))).toBe("NOT_CONFIRMED");
    expect((await review({ forget: learnedId, confirmed: true }))["forgotten"]).toMatchObject({ id: learnedId });
    expect(store.learned.read().overlays).toEqual([]);
    expect((await edit(0)).begin["learned"]).toBeUndefined();
  });

  it("leaves a learned file that does not read alone, and edits go on without it", async () => {
    mkdirSync(store.dir, { recursive: true });
    writeFileSync(store.learned.file, "{ not json");
    expect((await edit(8)).begin["learned"]).toBeUndefined();
    expect(String((await review())["learned_problem"])).toContain("does not read");
    expect(readFileSync(store.learned.file, "utf8")).toBe("{ not json");
  });
});
