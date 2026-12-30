// The stated preferences (issue #482, step M1): src/memory/stated.ts, the three memory tools (src/mcp/tools-memory.ts)
// and the `memory` field of results (src/mcp/memory-notes.ts), against the simulated Lightroom.

import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { MAX_PREFERENCES, MemoryStore, holdsFor, type Preference } from "../src/memory/index.js";
import { toToolError } from "../src/mcp/errors.js";
import { Tools } from "../src/mcp/index.js";
import { MAX_SHOWN, TELL_AGAIN_MS, stagesOf } from "../src/mcp/memory-notes.js";
import { PreviewService } from "../src/preview/index.js";
import { client, clean, logDir, map, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let store: MemoryStore;
let tools: Tools;
let clock: Date;
let sweeps: number;
beforeEach(() => {
  clock = new Date("2026-12-30T12:00:00Z");
  sweeps = 0;
  store = new MemoryStore(path.join(tmp, "memory"));
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, memory: store, sweepMemory: () => void sweeps++, now: () => clock, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);
const say = (text: string, extra: Record<string, unknown> = {}) => tools.remember({ text, stage: "develop", confirmed: true, ...extra });
const idOf = async (p: ReturnType<typeof say>) => ((await p).json["remembered"] as Preference).id;
const DEVELOP = { name: "lr_set_develop_settings", groups: ["develop"] };
const field = (def: { name: string; groups: string[] }, json: Record<string, unknown> = { ok: true }) => tools.addMemory(def, { json }).json["memory"] as { preferences: Array<{ id: string; text: string }>; more?: number } | undefined;

describe("holdsFor", () => {
  const p = (stage: Preference["stage"], scope: Preference["scope"] = {}): Preference => ({ id: "x", text: "t", stage, scope, created: "" });
  it("goes by the stage, and by every part of the scope", () => {
    expect(holdsFor(p("develop"), { stages: ["develop"], scoped: false })).toBe(true);
    expect(holdsFor(p("files"), { stages: ["develop"], scoped: false })).toBe(false);
    expect(holdsFor(p("any"), { stages: ["files"], scoped: false })).toBe(true);
    expect(holdsFor(p("develop", { intent_id: "a" }), { stages: ["develop"], scoped: false })).toBe(false);
    expect(holdsFor(p("develop", { intent_id: "a", pipeline: "raw" }), { stages: ["develop"], intent_id: "a", pipeline: "raw", scoped: true })).toBe(true);
    expect(holdsFor(p("develop", { intent_id: "a", pipeline: "raw" }), { stages: ["develop"], intent_id: "a", pipeline: "rendered", scoped: true })).toBe(false);
    expect(holdsFor(p("any", { catalog: "D:\\Cat\\A.lrcat" }), { stages: ["files"], catalog: "d:/cat/a.lrcat", scoped: false })).toBe(true);
    expect(holdsFor(p("any", { catalog: "D:\\Cat\\A.lrcat" }), { stages: ["files"], scoped: false })).toBe(false);
  });
  it("maps the tool groups to stages: masks are develop, core has none", () => {
    expect(stagesOf(["masks", "develop"])).toEqual(["develop"]);
    expect(stagesOf(["core"])).toEqual([]);
  });
});

describe("lr_remember and lr_review_memory", () => {
  it("writes nothing without the user's yes", async () => {
    expect(await codeOf(tools.remember({ text: "No crushed blacks.", stage: "develop", confirmed: false }))).toBe("NOT_CONFIRMED");
    expect(existsSync(store.stated.file)).toBe(false);
  });

  it("keeps the words as given, lists them, replaces one and forgets one, with a history line each", async () => {
    const first = await idOf(say("  No crushed blacks on portraits.  "));
    const second = await idOf(say("Web exports at 2048 px.", { stage: "files" }));
    const third = await idOf(say("Keep a little black in portraits.", { replaces: first }));
    const listed = (await tools.reviewMemory({})).json;
    expect((listed["preferences"] as Preference[]).map((p) => [p.id, p.text, p.stage])).toEqual([[second, "Web exports at 2048 px.", "files"], [third, "Keep a little black in portraits.", "develop"]]);
    expect(listed["recorded"]).toMatchObject({ sessions: 0 });
    expect(sweeps).toBe(1); // the sessions that just ended are taken in before they are counted
    expect(await codeOf(tools.reviewMemory({ forget: second }))).toBe("NOT_CONFIRMED");
    expect((await tools.reviewMemory({ forget: second, confirmed: true })).json["forgotten"]).toMatchObject({ id: second });
    expect(await codeOf(tools.reviewMemory({ forget: second, confirmed: true }))).toBe("MEMORY_NOT_FOUND");
    expect(await codeOf(say("x", { replaces: "nope" }))).toBe("MEMORY_NOT_FOUND");
    const history = readFileSync(path.join(store.dir, "history.jsonl"), "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { action: string }).action);
    expect(history).toEqual(["remember", "remember", "replace", "forget"]);
  });

  it("refuses a look that does not exist, and a catalog scope while the open catalog is not known", async () => {
    expect(await codeOf(say("x", { intent_id: "no_such_look" }))).toBe("INTENT_NOT_FOUND");
    expect(await codeOf(say("x", { this_catalog: true }))).toBe("BRIDGE_DISCONNECTED");
  });

  it("leaves a file it cannot read alone, says so, and delivers nothing from it", async () => {
    await say("One.");
    writeFileSync(store.stated.file, "{ not json");
    expect(await codeOf(say("Two."))).toBe("MEMORY_UNREADABLE");
    expect(readFileSync(store.stated.file, "utf8")).toBe("{ not json");
    expect((await tools.reviewMemory({})).json["problem"]).toContain("does not read");
    expect(field(DEVELOP)).toBeUndefined();
  });

  it("pages lr_get_memory, keeps the change when the history line fails, waits for another engine's lock and takes over a stale one", async () => {
    for (let i = 0; i < 45; i++) store.stated.remember({ text: `p${i}`, stage: "any", scope: {} }, new Date());
    const one = (await tools.getMemory({})).json;
    expect([(one["preferences"] as Preference[]).length, one["total"], one["more"], one["next_offset"]]).toEqual([40, 45, 5, 40]);
    const two = (await tools.getMemory({ offset: 40 })).json;
    expect([(two["preferences"] as Preference[]).map((p) => p.text).at(-1), two["more"]]).toEqual(["p0", undefined]);
    rmSync(path.join(store.dir, "history.jsonl"));
    mkdirSync(path.join(store.dir, "history.jsonl")); // an append to a folder fails
    const saved = (await say("Kept anyway.")).json;
    expect(saved["history_problem"]).toContain("could not be added");
    expect(store.stated.read().preferences.at(-1)?.text).toBe("Kept anyway.");
    const lock = path.join(store.dir, "stated.lock");
    writeFileSync(lock, "");
    expect(await codeOf(say("Blocked."))).toBe("MEMORY_BUSY");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    expect((await say("After a stale lock.")).json["ok"]).toBe(true);
    expect(existsSync(lock)).toBe(false);
  }, 15_000);

  it("stops at the limit", () => {
    for (let i = 0; i < MAX_PREFERENCES; i++) store.stated.remember({ text: `p${i}`, stage: "any", scope: {} }, new Date());
    expect(() => store.stated.remember({ text: "one more", stage: "any", scope: {} }, new Date())).toThrow(/limit/);
  });
});

describe("the memory field of results", () => {
  it("comes on a tool of that kind of work, not again within TELL_AGAIN_MS unless it changed, and never on core or memory tools", async () => {
    await say("No crushed blacks.");
    await say("Web exports at 2048 px.", { stage: "files" });
    expect(field({ name: "lr_help", groups: ["core"] })).toBeUndefined();
    expect(field({ name: "lr_get_preview", groups: ["core"] })).toBeUndefined();
    expect(field(DEVELOP)?.preferences.map((p) => p.text)).toEqual(["No crushed blacks."]);
    expect(field(DEVELOP)).toBeUndefined();
    expect(field({ name: "lr_export_photos", groups: ["files"] })?.preferences.map((p) => p.text)).toEqual(["Web exports at 2048 px."]);
    await say("Warm skin.");
    expect(field(DEVELOP)?.preferences.map((p) => p.text)).toEqual(["Warm skin.", "No crushed blacks."]);
    expect(tools.addMemory(DEVELOP, { json: { ok: false } }).json["memory"]).toBeUndefined();
  });

  it("comes again after TELL_AGAIN_MS, for a new chat on the same engine", async () => {
    await say("Keep flags I set.", { stage: "culling" });
    const CULL = { name: "lr_find_duplicates", groups: ["culling"] };
    expect(field(CULL)?.preferences).toHaveLength(1);
    clock = new Date(clock.getTime() + TELL_AGAIN_MS - 1);
    expect(field(CULL)).toBeUndefined();
    clock = new Date(clock.getTime() + 1);
    expect(field(CULL)?.preferences.map((p) => p.text)).toEqual(["Keep flags I set."]);
    expect(field(CULL)).toBeUndefined();
  });

  it("comes on every lr_begin_session with what holds for that look and file, newest first, capped", async () => {
    clean();
    await say("General.");
    await say("Only with test_plain.", { intent_id: "test_plain" });
    await say("Only with test_prior.", { intent_id: "test_prior" });
    await say("Only on JPEGs.", { pipeline: "rendered" });
    await say("Files only.", { stage: "files" });
    const begun = await tools.beginSession({ max_passes: 4, intent_id: "test_plain", return_image: "none" });
    const BEGIN = { name: "lr_begin_session", groups: ["develop"] };
    expect(field(BEGIN, begun.json)?.preferences.map((p) => p.text)).toEqual(["Only with test_plain.", "General."]);
    expect(field(BEGIN, begun.json)?.preferences).toHaveLength(2); // every session, not once
    for (let i = 0; i < MAX_SHOWN; i++) await say(`More ${i}.`);
    // A correction of the oldest is the newest, so it is among those shown (Greptile, PR #484).
    const general = (await tools.reviewMemory({})).json["preferences"] as Preference[];
    await say("General, corrected.", { replaces: general.find((p) => p.text === "General.")!.id });
    expect(field(BEGIN, begun.json)?.preferences[0]?.text).toBe("General, corrected.");
    const many = field(BEGIN, begun.json);
    expect(many?.preferences).toHaveLength(MAX_SHOWN);
    expect(many?.more).toBe(2);
    const got = (await tools.getMemory({ stage: "develop", intent_id: "test_plain", pipeline: "raw" })).json["preferences"] as Preference[];
    expect(got).toHaveLength(MAX_SHOWN + 2);
    expect(got.map((p) => p.text)).not.toContain("Only on JPEGs.");
  });
});
