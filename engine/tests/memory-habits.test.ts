// The habits outside the edit (issue #482, step M4): src/memory/habits.ts, src/memory/habit-store.ts and
// src/mcp/tools-memory-habits.ts. The tool calls are stood in for by the hook the server calls after each one
// (Tools.addMemory with the call's arguments), so no Lightroom is needed.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { HABIT_MIN_CALLS, MemoryStore, callOf, habitProposals, usual, workOf, type Call } from "../src/memory/index.js";
import { DEFAULT_MAX_DISTANCE, DEFAULT_WINDOW_SECONDS } from "../src/mcp/tools-duplicates.js";
import { toToolError } from "../src/mcp/errors.js";
import { Tools, createServer } from "../src/mcp/index.js";
import { TELL_AGAIN_MS } from "../src/mcp/memory-notes.js";
import { PreviewService } from "../src/preview/index.js";
import { ID, client, logDir, map, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let store: MemoryStore;
let tools: Tools;
let clock: Date;
beforeEach(() => {
  clock = new Date("2026-12-30T12:00:00Z");
  const sweeps = { n: 0 };
  store = new MemoryStore(path.join(tmp, "memory"));
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, memory: store, sweepMemory: () => void sweeps.n++, now: () => clock, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

type Json = Record<string, unknown>;
const IMPORT = { name: "lr_import_photos", groups: ["files"] };
const EXPORT = { name: "lr_export_photos", groups: ["files"] };
const DUPLICATES = { name: "lr_find_duplicates", groups: ["culling"] };
const FLAG = { name: "lr_set_flag", groups: ["library", "culling"] };
const tick = () => void (clock = new Date(clock.getTime() + 60_000));
/** A tool call that worked, as the server hands it to the memory. */
const DONE: Record<string, Json> = { lr_import_photos: { imported: [{ uuid: "u" }], already_in_catalog: [], failed: [] }, lr_export_photos: { exported: [{ uuid: "u" }], failed: [] }, lr_find_duplicates: { complete: true, groups: [] } };
const did = (def: { name: string; groups: string[] }, args: Json, json: Json = { ...(DONE[def.name] ?? { ok: true }) }): Json => {
  tick();
  return tools.addMemory(def, { json }, args).json;
};
const offered = (j: Json): Json[] => ((j["memory_proposals"] as { proposals?: Json[] } | undefined)?.proposals ?? []);
const review = async (args: Json = {}): Promise<Json> => (await tools.reviewMemory(args)).json;
const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);
const card = (n: number) => ({ source: `E:\\DCIM\\10${n}NCZ_8`, copy_to: "D:\\Photos\\2026", folder_template: "{yyyy}-{mm}-{dd}", stack_gap_seconds: 2 });
const calls = (work: string, values: Array<Record<string, string | number | boolean>>): Call[] => values.map((v, i) => ({ at: `2026-12-0${i + 1}T00:00:00.000Z`, work, values: v }));

describe("callOf", () => {
  const at = new Date("2026-12-30T12:00:00Z");
  it("keeps how an import was done, never which photos, and not a dry run or a call that goes on", () => {
    expect(callOf("lr_import_photos", { source: "E:\\DCIM", files: ["a.NEF"], recursive: true }, at)?.values).toEqual({ source: "E:\\DCIM", recursive: true });
    expect(callOf("lr_import_photos", { source: "E:\\DCIM", dry_run: true }, at)).toBeNull();
    expect(callOf("lr_import_photos", { source: "E:\\DCIM", dry_run: false }, at)?.work).toBe("import");
    expect(callOf("lr_import_photos", { source: "E:\\DCIM", resume_after: "E:\\DCIM\\a.NEF" }, at)).toBeNull();
    expect(callOf("lr_export_photos", { uuids: ["u"], folder: "D:\\Out", format: "jpeg", done_before: 4 }, at)).toBeNull();
    expect(callOf("lr_get_preview", { uuid: "u" }, at)).toBeNull();
  });
  it("keeps the folder of a source that is one photo file, there or gone, and a folder as it is", () => {
    expect(callOf("lr_import_photos", { source: "E:\\DCIM\\100NCZ_8\\_OZ80093.NEF" }, at)?.values).toEqual({ source: "E:\\DCIM\\100NCZ_8" });
    expect(callOf("lr_browse_files", { source: "E:/DCIM/100NCZ_8/_OZ80093.jpg" }, at)?.values).toEqual({ source: "E:\\DCIM\\100NCZ_8" });
    expect(callOf("lr_import_photos", { source: "E:\\DCIM\\100NCZ_8" }, at)?.values).toEqual({ source: "E:\\DCIM\\100NCZ_8" });
    expect(callOf("lr_import_photos", { source: tmp }, at)?.values).toEqual({ source: tmp }); // a folder that is there, whatever its name
  });
  it("counts a search with its limits left out as one with the tool's defaults", () => {
    expect(workOf("find_duplicates")?.defaults).toEqual({ time_window_seconds: DEFAULT_WINDOW_SECONDS, max_distance: DEFAULT_MAX_DISTANCE });
    expect(callOf("lr_find_duplicates", { uuids: ["a", "b"] }, at)?.values).toEqual({ time_window_seconds: DEFAULT_WINDOW_SECONDS, max_distance: DEFAULT_MAX_DISTANCE });
    expect(callOf("lr_find_duplicates", { uuids: ["a", "b"], max_distance: 4 }, at)?.values).toEqual({ time_window_seconds: DEFAULT_WINDOW_SECONDS, max_distance: 4 });
  });
  it("counts a mark by what it marks with, and not a mark taken off", () => {
    expect(callOf("lr_set_flag", { uuids: ["u"], flag: "reject" }, at)?.values).toEqual({ with: "pick and reject flags" });
    expect(callOf("lr_set_rating", { uuids: ["u"], rating: 3 }, at)?.values).toEqual({ with: "stars" });
    expect(callOf("lr_set_rating", { uuids: ["u"], rating: 0 }, at)).toBeNull();
    expect(callOf("lr_set_color_label", { uuids: ["u"], label: "none" }, at)).toBeNull();
  });
});

describe("usual", () => {
  it(`needs ${HABIT_MIN_CALLS} calls, and a value in at least 70% of them`, () => {
    const two = calls("export", [{ format: "jpeg" }, { format: "jpeg" }]);
    expect(usual(two, "export")).toBeNull();
    const four = calls("export", [{ format: "jpeg", long_edge: 2048 }, { format: "jpeg", long_edge: 2048 }, { format: "jpeg", long_edge: 4096 }, { format: "tiff", long_edge: 2048 }]);
    expect(usual(four, "export")?.values).toEqual({ format: { value: "jpeg", count: 3 }, long_edge: { value: 2048, count: 3 } });
    const mixed = calls("export", [{ format: "jpeg" }, { format: "tiff" }, { format: "png" }]);
    expect(usual(mixed, "export")).toBeNull();
  });
  it("takes one folder whatever its case and slashes, else the folder that holds most of them, never a drive", () => {
    const one = calls("import", [{ source: "E:\\DCIM" }, { source: "e:/dcim/" }, { source: "E:\\DCIM" }]);
    expect(usual(one, "import")?.values["source"]).toEqual({ value: "E:\\DCIM", count: 3 });
    const numbered = calls("import", [{ source: "E:\\DCIM\\100NCZ_8" }, { source: "E:\\DCIM\\101NCZ_8" }, { source: "E:\\DCIM\\102NCZ_8" }]);
    expect(usual(numbered, "import")?.values["source"]).toEqual({ value: "E:\\DCIM", count: 3, within: true });
    const drives = calls("import", [{ source: "E:\\A" }, { source: "E:\\B" }, { source: "E:\\C" }]);
    expect(usual(drives, "import")).toBeNull();
  });
  it("tells a naming template by its case, and never proposes a tool's own defaults unless a habit is in force", () => {
    const web = calls("import", [{ name_template: "Web-{name}" }, { name_template: "Web-{name}" }, { name_template: "Web-{name}" }]);
    const found = usual(web, "import");
    const habit = { id: "h1", work: "import", values: found?.values ?? {}, accepted: "", evidence: found?.evidence ?? { calls: 3, from: "", to: "" } };
    const upper = calls("import", [{ name_template: "WEB-{name}" }, { name_template: "WEB-{name}" }, { name_template: "WEB-{name}" }]);
    expect(habitProposals(upper, { habits: [habit], since: {} }).map((p) => p.replaces)).toEqual(["h1"]);
    const defaults = calls("find_duplicates", [{ time_window_seconds: 5, max_distance: 10 }, { time_window_seconds: 5, max_distance: 10 }, { time_window_seconds: 5, max_distance: 10 }]);
    expect(habitProposals(defaults, { habits: [], since: {} })).toEqual([]);
    const tight = { id: "h2", work: "find_duplicates", values: { max_distance: { value: 4, count: 3 } }, accepted: "", evidence: { calls: 3, from: "", to: "" } };
    expect(habitProposals(defaults, { habits: [tight], since: {} }).map((p) => p.replaces)).toEqual(["h2"]);
    // Searches with the defaults count among the last ones: three with a limit of the user's own among ten are not usual.
    const few = calls("find_duplicates", [...Array.from({ length: 6 }, () => ({ time_window_seconds: 5, max_distance: 10 })), { time_window_seconds: 5, max_distance: 4 }, { time_window_seconds: 5, max_distance: 4 }, { time_window_seconds: 5, max_distance: 4 }]);
    expect(usual(few, "find_duplicates")?.values["max_distance"]).toBeUndefined();
  });
  it("counts only the calls since the user last decided, and proposes nothing that is the habit in force", () => {
    const three = calls("export", [{ format: "jpeg" }, { format: "jpeg" }, { format: "jpeg" }]);
    expect(habitProposals(three, { habits: [], since: {} })).toHaveLength(1);
    expect(habitProposals(three, { habits: [], since: { export: "2026-12-02T00:00:00.000Z" } })).toHaveLength(0);
    const found = usual(three, "export");
    expect(habitProposals(three, { habits: [{ id: "h1", work: "export", values: found?.values ?? {}, accepted: "", evidence: found?.evidence ?? { calls: 3, from: "", to: "" } }], since: {} })).toHaveLength(0);
  });
});

describe("a habit at the tools", () => {
  it("is proposed in the result of the third import done the same way, once, and is no habit until the user says yes", async () => {
    expect(offered(did(IMPORT, card(0)))).toHaveLength(0);
    expect(offered(did(IMPORT, card(1)))).toHaveLength(0);
    const [p] = offered(did(IMPORT, card(2)));
    expect(p?.["in_words"]).toBe('In your last 3 imports: from a folder in E:\\DCIM (3 of 3), copied to D:\\Photos\\2026 (3 of 3), folders named {yyyy}-{mm}-{dd} (3 of 3), stacked when taken within seconds 2 (3 of 3). Proposal: remember this as your usual import, used when you say "as usual".');
    expect(offered(did(IMPORT, card(3)))).toHaveLength(0); // the same proposal, already offered in this run
    expect(((await review())["proposals"] as Json[]).map((x) => x["id"])).toEqual([p?.["id"]]);
    expect((await tools.getMemory({ stage: "files" })).json["habits"]).toBeUndefined();
    expect(((await tools.getMemory({ stage: "files" })).json["habit_proposals"] as Json[])).toHaveLength(1);
    expect(await codeOf(tools.reviewMemory({ accept: String(p?.["id"]) }))).toBe("NOT_CONFIRMED");
    expect(existsSync(store.habits.file)).toBe(false);
  });

  it("after the yes: lr_get_memory gives it with arguments to pass on, the tools of that work name it, and forget takes it out", async () => {
    for (let n = 0; n < 3; n++) did(IMPORT, card(n));
    const id = String(((await review())["proposals"] as Json[])[0]?.["id"]);
    const habit = (await review({ accept: id, confirmed: true }))["habit"] as Json;
    expect(habit["tool"]).toBe("lr_import_photos");
    expect(habit["arguments"]).toEqual({ copy_to: "D:\\Photos\\2026", folder_template: "{yyyy}-{mm}-{dd}", stack_gap_seconds: 2 }); // not the source: it is "a folder in"
    expect(habit["in_words"]).toBe("Your usual import: from a folder in E:\\DCIM, copied to D:\\Photos\\2026, folders named {yyyy}-{mm}-{dd}, stacked when taken within seconds 2.");
    expect(((await tools.getMemory({ stage: "files" })).json["habits"] as Json[]).map((h) => h["id"])).toEqual([habit["id"]]);
    expect((await tools.getMemory({ stage: "develop" })).json["habits"]).toBeUndefined();
    expect((await review())["proposals"]).toEqual([]);
    // A files tool names it, and not again within TELL_AGAIN_MS.
    const named = (j: Json) => ((j["memory"] as { habits?: Json[] } | undefined)?.habits ?? []).map((h) => h["id"]);
    expect(named(did(EXPORT, { uuids: ["u"], folder: "D:\\Out", format: "jpeg" }))).toEqual([habit["id"]]);
    expect(named(did(EXPORT, { uuids: ["u"], folder: "D:\\Out", format: "jpeg" }))).toEqual([]);
    clock = new Date(clock.getTime() + TELL_AGAIN_MS);
    expect(named(did(EXPORT, { uuids: ["u"], folder: "D:\\Out", format: "jpeg" }))).toEqual([habit["id"]]);
    expect(named(did({ name: "lr_set_develop_settings", groups: ["develop"] }, {}))).toEqual([]);
    // More imports the same way propose nothing; forget takes it out and history keeps it.
    expect(offered(did(IMPORT, card(4)))).toHaveLength(0);
    expect(await codeOf(tools.reviewMemory({ forget: String(habit["id"]) }))).toBe("NOT_CONFIRMED");
    expect(((await review({ forget: String(habit["id"]), confirmed: true }))["forgotten"] as Json)["id"]).toBe(habit["id"]);
    expect((await review())["habits"]).toEqual([]);
    expect(readFileSync(path.join(store.dir, "history.jsonl"), "utf8").trim().split("\n").map((l) => (JSON.parse(l) as Json)["action"])).toEqual(["habit", "forget_habit"]);
  });

  it("a no keeps nothing and does not come back from the same calls; a changed way is proposed in place of the habit", async () => {
    for (let n = 0; n < 3; n++) did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg", long_edge: 2048 });
    const first = String(((await review())["proposals"] as Json[])[0]?.["id"]);
    expect((await review({ decline: first, confirmed: true }))["declined"]).toBeDefined();
    expect((await review())["proposals"]).toEqual([]);
    expect(offered(did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg", long_edge: 2048 }))).toHaveLength(0); // one call since the no
    did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg", long_edge: 2048 });
    const [again] = offered(did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg", long_edge: 2048 }));
    expect(again?.["in_words"]).toContain("In your last 3 exports: into D:\\Web (3 of 3), format jpeg (3 of 3), long edge in pixels 2048 (3 of 3).");
    const habit = (await review({ accept: String(again?.["id"]), confirmed: true }))["habit"] as Json;
    for (let n = 0; n < 2; n++) expect(offered(did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg", long_edge: 3000 }))).toHaveLength(0);
    const [changed] = offered(did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg", long_edge: 3000 }));
    expect(changed?.["replaces"]).toBe(habit["id"]);
    expect(changed?.["in_words"]).toContain("Proposal: make this your usual export in place of the one remembered.");
    const next = (await review({ accept: String(changed?.["id"]), confirmed: true }))["habit"] as Json;
    expect(((await review())["habits"] as Json[]).map((h) => h["id"])).toEqual([next["id"]]);
  });

  it("counts nothing from a call that failed or a dry run, and marks by what they mark with", async () => {
    for (let n = 0; n < 4; n++) did(IMPORT, card(n), { ok: false });
    for (let n = 0; n < 4; n++) did(IMPORT, card(n), { imported: [], already_in_catalog: [], failed: [{ file: "a.NEF" }] }); // no error, and nothing imported
    for (let n = 0; n < 4; n++) did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg" }, { exported: [], failed: [{ uuid: "u" }] });
    for (let n = 0; n < 4; n++) did(DUPLICATES, { uuids: ["a", "b"], max_distance: 4 }, { complete: false, next: "call again" }); // called again with the same photos
    for (let n = 0; n < 4; n++) did(IMPORT, { ...card(n), dry_run: true });
    expect(store.habits.calls()).toEqual([]);
    did(FLAG, { uuids: ["a"], flag: "reject" });
    did(FLAG, { uuids: ["b"], flag: "pick" });
    did({ name: "lr_set_rating", groups: ["library", "culling"] }, { uuids: ["c"], rating: 4 });
    const [p] = offered(did(FLAG, { uuids: ["d"], flag: "reject" }));
    expect(p?.["in_words"]).toBe('In your last 4 calls that marked photos: with pick and reject flags (3 of 4). Proposal: remember this as your usual way to mark photos, used when you say "as usual".');
    const habit = (await review({ accept: String(p?.["id"]), confirmed: true }))["habit"] as Json;
    expect(habit["tool"]).toBeUndefined();
    expect(((await tools.getMemory({ stage: "culling" })).json["habits"] as Json[])).toHaveLength(1);
  });

  it("goes on when habits.json does not read: no proposals, the problem named, nothing overwritten", async () => {
    for (let n = 0; n < 3; n++) did(IMPORT, card(n));
    const { writeFileSync } = await import("node:fs");
    writeFileSync(store.habits.file, "{ not json", "utf8");
    expect(offered(did(IMPORT, card(3)))).toHaveLength(0);
    const all = await review();
    expect(all["proposals"]).toEqual([]);
    expect(String(all["habits_problem"])).toContain("does not read");
    expect(readFileSync(store.habits.file, "utf8")).toBe("{ not json");
  });
});

describe("calls.jsonl", () => {
  it("is read from its end only, and a line cut off by a crash does not swallow the next", async () => {
    const { appendFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(store.dir, { recursive: true });
    appendFileSync(store.habits.callsFile, '{"at":"2026-12-01T00:00:00.000Z","work":"export","values":{"format":"jp', "utf8");
    did(EXPORT, { uuids: ["u"], folder: "D:\\Web", format: "jpeg" });
    expect(store.habits.calls().map((c) => c.values)).toEqual([{ folder: "D:\\Web", format: "jpeg" }]);
    const line = `${JSON.stringify({ at: "2026-12-02T00:00:00.000Z", work: "marks", values: { with: "stars" } })}\n`;
    appendFileSync(store.habits.callsFile, line.repeat(30_000), "utf8"); // about 2.4 MB, more than is read
    const read = store.habits.calls();
    expect(read.length).toBeLessThanOrEqual(2000);
    expect(read.at(-1)?.values).toEqual({ with: "stars" });
    did(FLAG, { uuids: ["a"], flag: "pick" });
    expect(store.habits.calls().at(-1)?.values).toEqual({ with: "pick and reject flags" });
  });
});

describe("over MCP", () => {
  it("the server hands each call's arguments to the memory: the third rating carries the proposal", async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer(tools).connect(serverSide);
    const mcp = new Client({ name: "habits", version: "0" });
    await mcp.connect(clientSide);
    const rate = async (rating: number): Promise<Json> => {
      tick();
      const res = await mcp.callTool({ name: "lr_set_rating", arguments: { uuids: [ID], rating } });
      return JSON.parse(String((res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text)) as Json;
    };
    expect(offered(await rate(3))).toHaveLength(0);
    expect(offered(await rate(0))).toHaveLength(0); // a rating taken off is not a mark
    expect(offered(await rate(4))).toHaveLength(0);
    const third = await rate(5);
    await mcp.close();
    expect(offered(third)[0]?.["in_words"]).toContain("In your last 3 calls that marked photos: with stars (3 of 3).");
    expect(store.habits.calls().map((c) => c.values)).toEqual([{ with: "stars" }, { with: "stars" }, { with: "stars" }]);
  });
});
