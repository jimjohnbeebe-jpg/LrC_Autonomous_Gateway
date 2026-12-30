// looks:eval's memory run (issue #482, step M3) without Lightroom: the command's arguments, the copy of the memory,
// each edit's own folder, what an edit's record says it started from, and the result lines.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { armText, headlines, MASTERS_LINE, newRun, parseCli, runSchema, type Edit, type EvalMemory, type EvalRun } from "../src/devtools/looks-eval.js";
import { editMemoryDir, keepOutOfRecord, learnedIn, memoryFacts, snapshotMemory, SNAPSHOT } from "../src/devtools/looks-eval-memory.js";
import { DIGEST_SCHEMA_ID, MemoryStore, type DigestLine } from "../src/memory/index.js";
import { KnownLogFolders } from "../src/settings/index.js";

const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-eval-memory-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const at = new Date("2026-12-30T12:00:00Z");
const overlay = { id: "L1", name: "highlights", value: -8, pipeline: "raw", scope: {}, accepted: "2026-12-30T10:00:00.000Z", evidence: { edits: 7, agreeing: 6, median_move: -16, from: "2026-12-01", to: "2026-12-29" } };
/** A memory folder with one preference told for editing, one for files, and (when asked) one learned. */
function memoryWith(o: { learned?: boolean; develop?: boolean } = {}): string {
  const dir = temp();
  const store = new MemoryStore(dir);
  store.stated.remember({ text: "Export to D:\\Out.", stage: "files", scope: {} }, at);
  if (o.develop !== false) store.stated.remember({ text: "No crushed blacks.", stage: "develop", scope: {} }, at);
  if (o.learned) writeFileSync(store.learned.file, JSON.stringify({ schema: "lrc-avg/memory-learned/1", overlays: [overlay], since: {} }));
  return dir;
}
const line = (session: string, learned?: DigestLine["learned"]): DigestLine => ({ schema: DIGEST_SCHEMA_ID, file: `20261230-${session}`, session_id: session, started: "t", ended: "t", outcome: "accept", ended_by: null, engine: "test", lightroom: null, client: null, model: null, intent: { id: "none", source: "none" }, mode: "converge", tone_mode: null, photo: { uuid: "u", pipeline: "raw", camera_profile: null, process_version: "6" }, passes: {}, changed: null, user_moves: [], picked: null, clamped: {}, refused: {}, guardrail: {}, result: null, overlays: (learned ?? []).map((l) => l.id), ...(learned ? { learned } : {}) });

describe("parseCli --memory", () => {
  it("makes arm A memory off and arm B memory on, with the same look", () => {
    expect(parseCli(["--memory"])).toEqual({ mode: "new", armA: { intent: null, tone_mode: null, memory: "off" }, armB: { intent: null, tone_mode: null, memory: "on" }, timeoutMin: 20, memoryDir: null });
    const c = parseCli(["--memory", "--intent", "my_look", "--tone", "auto", "--memory-dir", "D:\\m", "--timeout-min", "5"]);
    expect(c).toEqual({ mode: "new", armA: { intent: "my_look", tone_mode: "auto", memory: "off" }, armB: { intent: "my_look", tone_mode: "auto", memory: "on" }, timeoutMin: 5, memoryDir: "D:\\m" });
  });
  it("refuses arms of its own, and its arguments without --memory", () => {
    expect(() => parseCli(["--memory", "--b-intent", "x"])).toThrow(/--intent and --tone, not --b-intent/);
    expect(() => parseCli(["--b-intent", "x", "--intent", "y"])).toThrow(/add --memory/);
    expect(() => parseCli(["--memory-dir", "D:\\m", "--b-intent", "x"])).toThrow(/add --memory/);
  });
  it("leaves an ordinary run without a memory arm", () => {
    const c = parseCli(["--b-intent", "x"]);
    expect(c).toEqual({ mode: "new", armA: { intent: null, tone_mode: null }, armB: { intent: "x", tone_mode: null }, timeoutMin: 20 });
  });
});

describe("snapshotMemory", () => {
  it("copies the folder's files, not its lock, and counts what reaches an edit", () => {
    const source = memoryWith({ learned: true });
    writeFileSync(path.join(source, "stated.lock"), "");
    mkdirSync(path.join(source, "sub"));
    const run = temp();
    const m = snapshotMemory(source, run);
    expect(m).toEqual({ source, snapshot: path.join(run, SNAPSHOT), develop_preferences: 1, learned: ["highlights 8 lower in your raw edits"] });
    expect(readdirSync(m.snapshot).sort()).toEqual(readdirSync(source).filter((f) => f !== "stated.lock" && f !== "sub").sort());
    expect(memoryFacts(m.snapshot)).toEqual({ develop_preferences: 1, learned: m.learned, problems: [] });
  });
  it("refuses a memory that reaches no edit, a missing folder and an unreadable file, leaving nothing", () => {
    const run = temp();
    expect(() => snapshotMemory(memoryWith({ develop: false }), run)).toThrow(/holds nothing that reaches an edit/);
    expect(() => snapshotMemory(path.join(run, "none"), run)).toThrow(/there is no memory folder/);
    const bad = memoryWith();
    writeFileSync(new MemoryStore(bad).learned.file, "{");
    expect(() => snapshotMemory(bad, run)).toThrow(/could not be read/);
    expect(readdirSync(run)).toEqual([]);
  });
});

describe("editMemoryDir and learnedIn", () => {
  it("gives a memory-on edit a copy of the snapshot and a memory-off edit an empty folder, anew each time", () => {
    const run = temp();
    const m = snapshotMemory(memoryWith({ learned: true }), run);
    const on = editMemoryDir(run, m, "01", "P", { intent: null, tone_mode: null, memory: "on" }) as string;
    const off = editMemoryDir(run, m, "01", "Q", { intent: null, tone_mode: null, memory: "off" }) as string;
    expect([on, off]).toEqual([path.join(run, "memory", "01P"), path.join(run, "memory", "01Q")]);
    expect(memoryFacts(on).learned).toEqual(m.learned);
    expect(readdirSync(off)).toEqual([]);
    // what the edit's engine and its client wrote is gone when the edit is tried again
    new MemoryStore(on).stated.remember({ text: "Brighter.", stage: "develop", scope: {} }, at);
    writeFileSync(path.join(off, "digest.jsonl"), "x\n");
    expect(memoryFacts(editMemoryDir(run, m, "01", "P", { intent: null, tone_mode: null, memory: "on" }) as string).develop_preferences).toBe(1);
    expect(readdirSync(editMemoryDir(run, m, "01", "Q", { intent: null, tone_mode: null, memory: "off" }) as string)).toEqual([]);
    // the photographer's own folder was only read
    expect(memoryFacts(m.source).develop_preferences).toBe(1);
  });
  it("leaves an ordinary arm to the engine's own memory, and stops without a snapshot", () => {
    const run = temp();
    expect(editMemoryDir(run, undefined, "01", "P", { intent: "x", tone_mode: null })).toBeNull();
    expect(existsSync(path.join(run, "memory"))).toBe(false);
    expect(() => editMemoryDir(run, undefined, "01", "P", { intent: null, tone_mode: null, memory: "on" })).toThrow(/no memory snapshot/);
  });
  it("reads from the edit's record how many learned preferences it started from", () => {
    const dir = temp();
    writeFileSync(path.join(dir, "digest.jsonl"), [line("s1", [{ id: "L1", name: "highlights", value: -8 }]), line("s2")].map((l) => JSON.stringify(l)).join("\n") + "\n");
    expect(learnedIn(dir, "s1")).toBe(1);
    expect(learnedIn(dir, "s2")).toBe(0);
    expect(learnedIn(dir, "s3")).toBeNull();
    expect(learnedIn(dir, null)).toBeNull();
    expect(learnedIn(temp(), "s1")).toBeNull();
  });
});

describe("keepOutOfRecord", () => {
  it("takes the run's log folder off the list of log folders and leaves the others in their order", () => {
    const dir = temp();
    const known = new KnownLogFolders(path.join(dir, "log_folders.json"));
    for (const d of ["a", "run", "b"]) known.remember(path.join(dir, d));
    expect(keepOutOfRecord(path.join(dir, "run"), known)).toBe(true);
    expect(known.list()).toEqual([path.join(dir, "b"), path.join(dir, "a")]);
    expect(keepOutOfRecord(path.join(dir, "run"), known)).toBe(true); // not on it: nothing to write
    expect(keepOutOfRecord(path.join(dir, "x"), new KnownLogFolders(path.join(dir, "none", "log_folders.json")))).toBe(true);
  });
  it("fails when the list cannot be written", () => {
    const dir = temp();
    const file = path.join(dir, "log_folders.json");
    const known = new KnownLogFolders(file);
    known.remember(path.join(dir, "run"));
    rmSync(file);
    mkdirSync(file); // a folder where the file was: the rename over it fails
    writeFileSync(path.join(file, "keep"), "");
    known.list = () => [path.join(dir, "run")]; // the list as it was read before the file went
    expect(keepOutOfRecord(path.join(dir, "run"), known)).toBe(false);
  });
});

describe("a memory run's result", () => {
  const memory: EvalMemory = { source: "m", snapshot: "s", develop_preferences: 2, learned: ["highlights 8 lower in your raw edits"] };
  const ok: Edit = { at: "t", exit: 0, timed_out: false, error: null, begun: true, session_id: "s", passes: 3, ended: "accept", client_error: false, turns: 9, minutes: 4.2, stdout: "x" };
  /** Four photos, P always memory on; Jim preferred memory on in three and memory off in one. */
  function run(): EvalRun {
    const r = newRun({ run: "20261230-190000", createdAt: "t", arms: { A: { intent: null, tone_mode: null, memory: "off" }, B: { intent: null, tone_mode: null, memory: "on" } }, timeoutMin: 20, logDir: "l", photos: [0, 1, 2, 3].map((i) => ({ uuid: `u${i}`, filename: `f${i}`, start: {} })), coin: () => 1, memory });
    r.photos.forEach((p, i) => {
      p.edits = { P: { ...ok, learned: i === 3 ? null : i === 2 ? 0 : 1 }, Q: { ...ok, learned: 0 } };
      p.judged = { at: "t", left: "P", answer: i === 0 ? "R" : "L", file: "f" };
    });
    r.masters = { at: "t", differing: Object.fromEntries(r.photos.map((p) => [p.uuid, []])) };
    return r;
  }
  it("says which won in words, and whether the memory reached the memory-on edits", () => {
    const lines = headlines(run());
    expect(lines.slice(0, 2)).toEqual(["Looks eval: WORKED", "B won 3 of 4 (ties 0), p = 0.625"]);
    expect(lines.slice(4)).toEqual([
      "memory on won 3 of 4, memory off won 1 (ties 0)",
      "memory in the copy: 1 learned preference(s), 2 told for editing; memory-on edits that started from a learned one: 2 of 4 (1 without a record)",
    ]);
    expect(armText(run().arms.B)).toBe("no intent, memory on");
    // --cleanup prints the masters line alone, which is no longer the last one (Greptile, PR #496)
    expect(lines.filter((l) => l.startsWith(MASTERS_LINE))).toEqual(["masters untouched: YES"]);
  });
  it("keeps the run file readable, and an ordinary run as it was", () => {
    expect(runSchema.parse(JSON.parse(JSON.stringify(run()))).memory).toEqual(memory);
    const plain = newRun({ run: "20261230-190000", createdAt: "t", arms: { A: { intent: null, tone_mode: null }, B: { intent: "x", tone_mode: null } }, timeoutMin: 20, logDir: "l", photos: [] });
    expect("memory" in plain).toBe(false);
    expect(headlines(plain)).toHaveLength(4);
    expect(armText(plain.arms.B)).toBe("intent x");
  });
});
