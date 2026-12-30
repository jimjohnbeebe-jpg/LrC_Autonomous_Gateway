// The memory digest (issue #482, step M0): src/memory/digest.ts and store.ts, on session logs the simulated Lightroom wrote.

import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DIGEST_SCHEMA_ID, MemoryStore, changedSettings, defaultMemoryDir, digestOf } from "../src/memory/index.js";
import { ID, clean, logDir, logFile, manager, readLog, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

let dir: string;
beforeEach(() => {
  dir = path.join(mkdtempSync(path.join(os.tmpdir(), "avg-memory-")), "memory");
});
afterEach(() => rmSync(path.dirname(dir), { recursive: true, force: true }));

const warmer = { settings: { temperature: 400 }, rationale: "warmer", return_image: "none" as const };
async function edit(outcome: "accept" | "revert"): Promise<void> {
  clean();
  await manager.begin({ max_passes: 4, intent_id: "test_plain" });
  await manager.step({ session_id: ID, ...warmer });
  await manager.end({ session_id: ID, outcome });
}

describe("digestOf", () => {
  it("is null while the session is open, and a line once it ended", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain" });
    await manager.step({ session_id: ID, ...warmer });
    expect(digestOf(readLog(), "x")).toBeNull();
    await manager.end({ session_id: ID, outcome: "accept" });
    const log = readLog();
    const line = digestOf(log, "x");
    expect(line).toMatchObject({ schema: DIGEST_SCHEMA_ID, file: "x", session_id: ID, outcome: "accept", intent: { id: "test_plain" }, mode: "converge", passes: { pass0: 1, step: 1 }, user_moves: [], overlays: [] });
    expect(line?.changed?.["temperature"]?.[1]).toBe(log.final_settings?.["temperature"]);
    expect(line?.changed?.["temperature"]?.[0]).not.toBe(line?.changed?.["temperature"]?.[1]);
    expect(line?.result?.clip_high_pct).toBe(log.passes.at(-1)?.metrics_after.clip_high_pct);
  });

  it("carries the sliders the user moved, and counts clamps by setting", async () => {
    await edit("accept");
    const log = readLog();
    log.user_moves = [{ at: log.started, target: "master", name: "vibrance", label: "Vibrance", before: 20, after: 12 }];
    log.passes[1]!.clamped = [
      { name: "exposure", requested: 9, applied: 5, reason: "range" },
      { name: "exposure", requested: 8, applied: 5, reason: "range" },
    ];
    expect(digestOf(log, "x")).toMatchObject({ user_moves: [{ name: "vibrance", before: 20, after: 12 }], clamped: { exposure: 2 } });
  });

  it("measures the photo the outcome kept: the pick after an accept, nothing after a revert or an Abort", async () => {
    await edit("accept");
    const log = readLog();
    const last = log.passes.at(-1)!;
    log.passes.push({ ...last, target: "B", metrics_after: { ...last.metrics_after, clip_high_pct: 42 } });
    log.picked = "B";
    expect(digestOf(log, "x")?.result?.clip_high_pct).toBe(42);
    expect(digestOf({ ...log, outcome: "revert" }, "x")?.result).toBeNull();
    expect(digestOf({ ...log, outcome: "aborted" }, "x")?.result).toBeNull();
    expect(digestOf({ ...log, outcome: "abandoned" }, "x")?.result?.clip_high_pct).toBe(last.metrics_after.clip_high_pct);
  });

  it("lists only the settings that differ, with null where one side has none", () => {
    expect(changedSettings({ a: 1, b: 2, c: [0, 0] }, { a: 1, b: 3, c: [0, 0], d: true })).toEqual({ b: [2, 3], d: [null, true] });
  });
});

describe("MemoryStore.sweep", () => {
  it("adds one line per ended session, once, and leaves recipes and open sessions out", async () => {
    await edit("accept");
    expect(existsSync(logFile().replace(/\.json$/, ".recipe.json"))).toBe(true);
    const store = new MemoryStore(dir);
    expect(store.sweep(logDir)).toEqual({ added: 1, skipped: 0 });
    expect(store.sweep(logDir)).toEqual({ added: 0, skipped: 0 });
    expect(store.digest().map((l) => [l.file, l.outcome])).toEqual([[path.basename(logFile(), ".json"), "accept"]]);
    expect(readFileSync(store.digestPath, "utf8").trim().split("\n")).toHaveLength(1);
    appendFileSync(store.digestPath, readFileSync(store.digestPath, "utf8")); // two engines swept at the same moment
    expect(store.digest()).toHaveLength(1);
  });

  it("takes in a log written before, passes over what it cannot read, and looks again the next time", async () => {
    await edit("revert");
    const earlier = path.join(logDir, "20260101-aaaaaa.json");
    copyFileSync(logFile(), earlier);
    const open = path.join(logDir, "20260102-bbbbbb.json");
    writeFileSync(open, JSON.stringify({ ...readLog(), ended: null, outcome: null }));
    writeFileSync(path.join(logDir, "20260103-cccccc.json"), "{ not json");
    const store = new MemoryStore(dir);
    expect(store.sweep(logDir)).toEqual({ added: 2, skipped: 2 });
    expect(store.digest().map((l) => l.outcome)).toEqual(["revert", "revert"]);
    copyFileSync(logFile(), open); // that session ended meanwhile
    expect(store.sweep(logDir)).toEqual({ added: 1, skipped: 1 });
  });

  it("never throws, and reads past a line cut off by a crash", async () => {
    const store = new MemoryStore(dir);
    expect(store.sweep(path.join(dir, "no-such-folder"))).toEqual({ added: 0, skipped: 0 });
    expect(store.digest()).toEqual([]);
    await edit("accept");
    store.sweep(logDir);
    appendFileSync(store.digestPath, '{"schema":"lrc-avg/memory-dig');
    expect(store.digest()).toHaveLength(1);
    copyFileSync(logFile(), path.join(logDir, "20260101-aaaaaa.json"));
    expect(store.sweep(logDir)).toEqual({ added: 1, skipped: 0 });
    expect(store.digest().map((l) => l.file)).toContain("20260101-aaaaaa"); // not joined to the cut-off line
  });
});

describe("defaultMemoryDir", () => {
  it("is LRC_AVG_MEMORY_DIR when set, else LrC-AVG\\memory in Documents", () => {
    expect(defaultMemoryDir({ LRC_AVG_MEMORY_DIR: "X:\\m" }, () => "D:\\Docs")).toBe("X:\\m");
    expect(defaultMemoryDir({}, () => path.join("D:", "Docs"))).toBe(path.join("D:", "Docs", "LrC-AVG", "memory"));
  });
});
