// Old logs deleted at the engine's start (issue #406): by exact name, age and folder, and never through a link.

import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tidyLogs } from "../src/log/index.js";

const DAY = 86_400_000;
let tmp: string;
let tools: string;
let deck: string;
const put = (dir: string, name: string, days: number): string => {
  const file = path.join(dir, name);
  writeFileSync(file, "{}\n");
  const at = new Date(Date.now() - days * DAY);
  utimesSync(file, at, at);
  return file;
};

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "avg-tidy-"));
  [tools, deck] = [path.join(tmp, "logs"), path.join(tmp, "hud")];
  mkdirSync(tools);
  mkdirSync(deck);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(tmp, { recursive: true, force: true });
});

it("deletes the tool log's days after 90 days and the Deck's starts after 30", () => {
  const old = [put(tools, "engine-20260101.jsonl", 91), put(deck, "hud_1767225600_4242.jsonl", 31)];
  const young = [put(tools, "engine-20260401.jsonl", 89), put(deck, "hud_1767225601_4242.jsonl", 29)];
  expect(tidyLogs({ tools, deck })).toBe(2);
  expect(old.map((f) => existsSync(f))).toEqual([false, false]);
  expect(young.map((f) => existsSync(f))).toEqual([true, true]);
});

it("leaves every other file however old: sessions, recipes, the write journal, near names, folders", () => {
  const names = ["20260101_abcdef.json", "recipe_abcdef.json", "writes-20260101.jsonl", "engine-20260101.jsonl.bak", "my-engine-20260101.jsonl", "engine-2026.jsonl", "hud_1_1.jsonl"];
  const kept = names.map((n) => put(tools, n, 900));
  mkdirSync(path.join(tools, "engine-20200101.jsonl"));
  expect(tidyLogs({ tools, deck })).toBe(0);
  expect(kept.every((f) => existsSync(f))).toBe(true);
});

// A file link needs a right that a plain Windows account may lack; a folder junction does not.
it("follows no link: not a linked folder, nor one inside a linked folder", () => {
  const elsewhere = path.join(tmp, "elsewhere");
  mkdirSync(elsewhere);
  const file = put(elsewhere, "engine-20260101.jsonl", 900);
  const link = path.join(tmp, "link");
  symlinkSync(elsewhere, link, "junction");
  expect(tidyLogs({ tools: link, deck: path.join(tmp, "none") })).toBe(0);
  const parent = path.join(tmp, "parent");
  symlinkSync(tmp, parent, "junction");
  expect(tidyLogs({ tools: path.join(parent, "elsewhere"), deck: path.join(tmp, "none") })).toBe(0);
  expect(existsSync(file)).toBe(true);
});

it("cleans the default folder only, never one named in LRC_AVG_LOG_DIR", () => {
  const local = path.join(tmp, "local", "LrC-AVG", "logs");
  mkdirSync(local, { recursive: true });
  vi.stubEnv("LOCALAPPDATA", path.join(tmp, "local"));
  vi.stubEnv("LRC_AVG_LOG_DIR", tools);
  const [chosen, standard] = [put(tools, "engine-20260101.jsonl", 900), put(local, "engine-20260101.jsonl", 900)];
  // The default folder named by hand is a chosen one too.
  vi.stubEnv("LRC_AVG_LOG_DIR", path.join(local, "."));
  expect(tidyLogs({ deck })).toBe(0);
  vi.stubEnv("LRC_AVG_LOG_DIR", tools);
  expect(tidyLogs({ deck })).toBe(1);
  expect([existsSync(chosen), existsSync(standard)]).toEqual([true, false]);
});
