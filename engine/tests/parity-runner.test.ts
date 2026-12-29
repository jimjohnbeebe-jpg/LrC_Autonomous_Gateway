// The parity runner (engine\src\devtools\parity\): order, going on after a failure and after a stop, the summary, the
// guards (catalog, plugin build), and a check against the simulated Lightroom, whose photos are taken out again.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildName, pluginProblem, type PluginFiles } from "../src/devtools/parity/build.js";
import { strengthAt } from "../src/devtools/parity/auto/import-presets-424.js";
import { RestartNeeded, Skip, type Kit, type Outcome } from "../src/devtools/parity/check.js";
import { attempt, importAll, stillAnswers, type Lightroom } from "../src/devtools/parity/kit.js";
import { register, runAll, save, STAGES, summary, unfinished, type Registered, type RunState } from "../src/devtools/parity/run.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools, type BridgeGate } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { client, lr, map, plugin, tmp, userDir, useSessionHarness } from "./helpers/session-harness.js";

const jim = vi.hoisted(() => ({ says: "y", asked: 0 }));
vi.mock("../src/devtools/mask-carry-probe.js", async (original) => ({ ...(await original<object>()), ask: () => (jim.asked++, Promise.resolve(jim.says)) }));

useSessionHarness();
const quiet = (): void => undefined;
const still = (): Promise<null> => Promise.resolve(null);
const checks = (...ids: string[]): Registered[] => ids.map((id) => ({ id, check: { title: id, issues: [1], run: () => Promise.resolve() } }));
const fresh = (...planned: string[]): RunState => ({ stage: "auto", build: "b1", started: "t", planned, checks: {} });

describe("going on with a run (Greptile, PR #432)", () => {
  it("needs the same content: every edit and every new file gives another build name", () => {
    const repo = mkdtempSync(path.join(tmp, "repo-"));
    const git = (...a: string[]): unknown => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { stdio: "pipe" });
    const write = (file: string, text: string): string => (writeFileSync(path.join(repo, file), text), buildName(repo));
    git("init", "-q");
    writeFileSync(path.join(repo, "a.ts"), "1\n");
    git("add", ".");
    git("commit", "-q", "-m", "x");
    const clean = buildName(repo);
    const names = [clean, write("a.ts", "2\n"), write("a.ts", "3\n"), write("b.ts", "1\n"), write("b.ts", "2\n")];
    expect(new Set(names).size).toBe(5);
    expect(buildName(repo)).toBe(names[4]);
    expect(clean).toMatch(/^[0-9a-f]{10}$/);
  });

  it("starts over when the saved file is not a run's", () => {
    const stage = mkdtempSync(path.join(tmp, "saved-"));
    const dir = path.join(stage, "run-1");
    save(dir, fresh("a"));
    expect(unfinished(stage, "b1")).not.toBeNull();
    for (const bad of ["{", "{}", JSON.stringify({ ...fresh("a"), planned: "a" }), JSON.stringify({ ...fresh("a"), checks: { a: 1 } })]) {
      writeFileSync(path.join(dir, "results.json"), bad);
      expect(unfinished(stage, "b1")).toBeNull();
    }
  });
});

describe("the checks of each stage", () => {
  const src = path.resolve("src/devtools/parity");
  it("are the files of its folder, by name, with a title; what asks Jim waits for the session", async () => {
    // Vitest loads the sources, so the folder of sources stands in for dist here.
    const lists = await Promise.all(STAGES.map((s) => register(src, src, s).catch((err: unknown) => String(err))));
    for (const list of lists) {
      if (typeof list === "string") throw new Error(list);
      expect(list.every((r) => r.check.title !== "")).toBe(true);
    }
    const [probes, auto, session] = lists as Registered[][];
    expect(probes!.some((r) => r.check.asks)).toBe(false);
    expect(auto!.map((r) => r.id)).toEqual(readdirSync(path.join(src, "auto")).map((f) => f.slice(0, -3)).sort());
    expect(session!.every((r) => r.check.asks)).toBe(true);
  });
});

describe("importing a check's photos", () => {
  /** A stand-in for lr_import_photos that takes `per` files a call; `stuck`: it never gets further. */
  const importer = (per: number, stuck = false) => {
    const files = Array.from({ length: 60 }, (_, i) => `f${String(i).padStart(2, "0")}.jpg`);
    const asked: unknown[] = [];
    const tools = { importPhotos: async (a: { resume_after?: string }) => {
      asked.push(a.resume_after);
      const from = a.resume_after === undefined ? 0 : files.indexOf(a.resume_after) + 1;
      const now = files.slice(from, from + per);
      const more = from + per < files.length;
      return { json: { imported: now.map((f) => ({ uuid: f, path: f })), ...(more ? { not_yet: 1, resume_after: stuck ? "f00.jpg" : now.at(-1) } : {}) } };
    } } as unknown as Tools;
    return { tools, asked, files };
  };
  it("goes on after a call that ran out of time, until every file is in", async () => {
    const { tools, asked, files } = importer(25);
    expect((await importAll(tools, tmp)).imported.map((p) => p["uuid"])).toEqual(files);
    expect(asked).toEqual([undefined, "f24.jpg", "f49.jpg"]);
  });
  it("stops when a call gets no further", async () => {
    const { tools, asked } = importer(1, true);
    await importAll(tools, tmp);
    expect(asked).toEqual([undefined, "f00.jpg"]);
  });
});

describe("a run", () => {
  it("goes on after a check that fails or throws, in order, and says FAILED", async () => {
    const state = fresh("a", "b", "c");
    const ran: string[] = [];
    const stop = await runAll({ dir: tmp, state, checks: checks("a", "b", "c"), say: quiet, answers: still, attempt: (r) => {
      ran.push(r.id);
      return r.id === "a" ? Promise.reject(new Error("broke")) : Promise.resolve({ status: "WORKED" });
    } });
    expect([stop, ran]).toEqual([null, ["a", "b", "c"]]);
    expect(state.checks["a"]).toMatchObject({ status: "FAILED", why: "Error: broke" });
    expect(summary(state)).toMatchObject({ headline: "FAILED" });
    expect(unfinished(path.dirname(tmp), "b1")).toBeNull();
  });

  it("stops when Lightroom is not there, and the next one does what is left, a check that was cut off again", async () => {
    const stage = path.join(tmp, "auto");
    const dir = path.join(stage, "run-1");
    const state = fresh("a", "b", "c");
    const out = (r: Registered): Promise<Outcome> => Promise.resolve(r.id === "b" ? { stop: "closed" } : { status: "WORKED" });
    expect(await runAll({ dir, state, checks: checks("a", "b", "c"), say: quiet, answers: still, attempt: out })).toBe("closed");
    expect(summary(state).headline).toBe("NOT FINISHED");
    // The computer went off during b.
    save(dir, { ...state, checks: { ...state.checks, b: { title: "b", issues: [1], status: "running", started: "t" } } });
    expect(unfinished(stage, "another build")).toBeNull();
    const before = unfinished(stage, "b1");
    const ran: string[] = [];
    await runAll({ dir: before!.dir, state: before!.state, checks: checks("a", "b", "c"), say: quiet, answers: still, attempt: (r) => (ran.push(r.id), Promise.resolve({ status: "WORKED" })) });
    expect(ran).toEqual(["b", "c"]);
    expect(before!.state.checks["b"]).toMatchObject({ status: "WORKED", interrupted_before: true });
    expect(summary(before!.state).headline).toBe("WORKED");
    expect(unfinished(stage, "b1")).toBeNull();
    expect((JSON.parse(readFileSync(path.join(dir, "results.json"), "utf8")) as RunState).finished).toBeDefined();
  });

  it("ends after a check that leaves Lightroom to be restarted, keeps its result, and goes on with the rest next time", async () => {
    const stage = path.join(tmp, "restart");
    const dir = path.join(stage, "run-1");
    const ran: string[] = [];
    const go = (state: RunState): Promise<string | null> => runAll({ dir, state, checks: checks("a", "b"), say: quiet, answers: () => Promise.reject(new Error("no answer")), attempt: (r) => (ran.push(r.id), Promise.resolve(r.id === "a" ? { status: "FAILED", why: "hangs", then_stop: "Restart Lightroom." } : { status: "WORKED" })) });
    expect(await go(fresh("a", "b"))).toBe("Restart Lightroom. (Error: no answer)");
    expect(ran).toEqual(["a"]);
    const left = unfinished(stage, "b1")!.state;
    expect(left.checks).toMatchObject({ a: { status: "FAILED", why: "hangs" } });
    expect(await go(left)).toBeNull();
    expect(ran).toEqual(["a", "b"]);
    expect(summary(left).headline).toBe("FAILED");
  });

  it("goes on after such a check when Lightroom still answers (Jim's session of 2026-12-28)", async () => {
    const state = fresh("a", "b");
    const ran: string[] = [];
    const stop = await runAll({ dir: path.join(tmp, "on"), state, checks: checks("a", "b"), say: quiet, answers: still, attempt: (r) => (ran.push(r.id), Promise.resolve(r.id === "a" ? { status: "FAILED", why: "memory", then_stop: "Restart Lightroom." } : { status: "WORKED" })) });
    expect([stop, ran]).toEqual([null, ["a", "b"]]);
    expect(summary(state).headline).toBe("FAILED");
  });

  it("does not call a run of skipped checks WORKED", async () => {
    const state = fresh("a");
    await runAll({ dir: tmp, state, checks: checks("a"), say: quiet, answers: still, attempt: () => Promise.resolve({ status: "SKIPPED", why: "no photo" }) });
    expect(summary(state).headline).toBe("FAILED");
  });
});

describe("the plugin that Lightroom loaded", () => {
  const files = (text: string, newest = 1_000_000): PluginFiles => ({ text: new Map([["Info.lua", text]]), newest });
  it("is refused when the main folder has another build, or its files changed since it was loaded", () => {
    const loadedAt = (ms: number): string => new Date(ms).toISOString();
    expect(pluginProblem(files("a"), files("a"), loadedAt(2_000_000))).toBeNull();
    expect(pluginProblem(files("a"), files("b"), loadedAt(2_000_000))).toContain("Info.lua");
    expect(pluginProblem(files("a"), files("a"), loadedAt(500_000))).toContain("before its files last changed");
    expect(pluginProblem(files("a"), files("a"), undefined)).toContain("before its files last changed");
  });
});

describe("a check in the simulated Lightroom", () => {
  let place: { root: string; out: string; fixtures: string; say: () => void };
  const open = (): Lightroom => {
    const previews = new PreviewService(client, { previewDir: path.join(tmp, "previews") });
    const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map, userDir }), sessionLogDir: tmp, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
    return { client, map, previews, tools, gate: { ready: () => Promise.resolve(), release: () => Promise.resolve() } as unknown as BridgeGate };
  };
  /** One photo of a run that was cut off, in the catalog and on disk. */
  const leftover = (): { file: string; removed: () => number } => {
    const root = mkdtempSync(path.join(tmp, "root-"));
    place = { root, out: path.join(root, "out"), fixtures: tmp, say: quiet };
    const dir = path.join(root, "photos-20261228T140000");
    mkdirSync(dir);
    const file = path.join(dir, "AVGparity-20261228T140000-1.NEF");
    writeFileSync(file, "raw");
    let there = true;
    let calls = 0;
    plugin.handlers.set("search_photos", () => ({ ok: true, payload: { count: there ? 1 : 0, photos: there ? [{ uuid: lr.uuid, local_id: 1, filename: path.basename(file), rating: 0, is_virtual_copy: false, path: file }] : [] } }));
    plugin.handlers.set("remove_photos", (p) => {
      calls++;
      there = false;
      return { ok: true, payload: { status: "removed", removed: p["photo_uuids"], not_removed: [], missing: [], count: 1, ms: 1 } };
    });
    return { file, removed: () => calls };
  };
  const run = (fn: (kit: Kit) => Promise<void>, why: string | null = null): Promise<Outcome> => attempt(fn, place, () => why, open);

  it("touches nothing in a Lightroom the guard refuses", async () => {
    const left = leftover();
    expect(await run(() => Promise.reject(new Error("ran")), "another catalog")).toEqual({ stop: "another catalog" });
    expect(left.removed()).toBe(0);
  });

  it("takes out what a run that was cut off left, and reports steps, a skip and a check that looked at nothing", async () => {
    const left = leftover();
    const out = await run(async (kit) => {
      kit.finding("answer", 42);
      await kit.step("holds", () => Promise.resolve({ checks: { yes: true }, detail: null }));
    });
    expect(out).toMatchObject({ status: "WORKED", result: { findings: { answer: 42 }, put_back: true } });
    expect(left.removed()).toBe(1);
    expect(readdirSync(place.root)).toEqual(["out"]);
    expect(await run(async (kit) => kit.step("does not", () => Promise.resolve({ checks: { no: false }, detail: null })))).toMatchObject({ status: "FAILED", why: "does not" });
    expect(await run(() => Promise.reject(new Skip("no photo")))).toMatchObject({ status: "SKIPPED", why: "no photo" });
    expect(await run(() => Promise.resolve())).toMatchObject({ status: "FAILED", why: "the check looked at nothing" });
  });

  it("asks nothing more of a Lightroom that may hang, not even to take the photos out", async () => {
    leftover();
    const later: string[] = [];
    const out = await run((kit) => {
      kit.finding("seen", 1);
      later.push(...plugin.received.map((r) => r.name));
      return Promise.reject(new RestartNeeded("it hangs"));
    });
    expect(out).toMatchObject({ status: "FAILED", why: expect.stringMatching(/it hangs.*photos stay/), result: { put_back: false }, then_stop: "Restart Lightroom." });
    expect(plugin.received.map((r) => r.name)).toEqual(later);
  });

  it("is asked for a render before a run goes on: it works, gives none in time, or has another catalog open", async () => {
    leftover();
    expect(await stillAnswers(() => null, open)).toBeNull();
    expect(plugin.received.filter((r) => r.name === "remove_photos")).toEqual([]);
    expect(await stillAnswers(() => "another catalog", open)).toBe("another catalog");
    plugin.handlers.set("export_preview", () => "silent");
    expect(await stillAnswers(() => null, open, 200)).toContain("within 0.2 s");
  });

  it("asks again while too few photos are selected, and never calls that WORKED", async () => {
    leftover();
    jim.says = "y";
    const selected = (count: number) => ({ ok: true as const, payload: { count, photos: Array.from({ length: count }, (_, i) => ({ uuid: `P${i}`, local_id: i + 1, filename: "a.NEF", rating: 0, is_virtual_copy: false })) } });
    const pick = (): Promise<Outcome> => run(async (kit) => kit.finding("got", await kit.selected(3, "of one sunset")));
    let reads = 0;
    plugin.handlers.set("get_selection", () => (++reads === 1 ? { ok: false, error: { code: "no_target_photo", message: "No photo is selected in Lightroom", recoverable: true } } : selected(reads === 2 ? 1 : 3)));
    jim.asked = 0;
    expect(await pick()).toMatchObject({ status: "WORKED", result: { findings: { got: ["P0", "P1", "P2"] } } });
    expect(jim.asked).toBe(3);
    plugin.handlers.set("get_selection", () => selected(1));
    expect(await pick()).toMatchObject({ status: "FAILED", why: "fewer than 3 photos were selected, 5 times" });
    jim.says = "n";
    expect(await pick()).toMatchObject({ status: "SKIPPED", why: "no 3 photos were selected: of one sunset" });
  });

  it("counts Jim's y or n as something looked at, not a question nobody answered (Greptile, PR #442)", async () => {
    leftover();
    jim.says = "y";
    const asks = (): Promise<Outcome> => run(async (kit) => void (await kit.ask("Does a slider show 37?")));
    expect(await asks()).toMatchObject({ status: "WORKED", result: { answers: { "Does a slider show 37?": "y" } } });
    jim.says = "no answer";
    expect(await asks()).toMatchObject({ status: "FAILED", why: "the check looked at nothing" });
  });
});

it("tells a preset that came on as saved from one at the strength last used (issue #424)", () => {
  const preset = { contrast: 40, shadows: -20, vibrance: 2, exposure: 1 };
  const at = (photo: Record<string, unknown>) => strengthAt(preset, photo, 40).came_on;
  expect([at({ contrast: 40, shadows: -20 }), at({ contrast: 16, shadows: -8 }), at({ contrast: 40, shadows: -8 }), at({})]).toEqual(["as saved", "as last used", "unclear", "unclear"]);
  expect(strengthAt({ exposure: 1 }, {}, 40).came_on).toBe("unclear");
});
