// GitHub issue #309 group 4: the write journal and lr_get_write_status, against a fake plugin (the Lua side is plugin\spec\Writes_spec.lua).

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { KEEP_OPERATIONS, WriteJournal, foldJournal } from "../src/log/index.js";
import { TOOL_DEFS, Tools, toToolError } from "../src/mcp/index.js";
import { observeCommand, photosOf, problemOf, recordWrites } from "../src/mcp/write-record.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

type Json = Record<string, unknown>;
let file: string;
let journal: WriteJournal;
let tools: Tools;
/** What the plugin remembers, by command id. */
let remembered: Map<string, { state: string; code?: string; status?: string }>;
/** How the next set_rating of a photo goes; done when not named. */
let fate: Map<string, "refused" | "silent" | "gate">;

/** An engine run on the same journal file. */
function engine(ensureBridge = () => client.waitConnected(2000).then(() => undefined)): void {
  journal = new WriteJournal(file);
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge, journal });
}

beforeEach(() => {
  file = path.join(tmp, "data", "writes.jsonl");
  [remembered, fate] = [new Map(), new Map()];
  engine();
  plugin.handlers.set("set_rating", (p, id) => {
    const uuid = p["photo_uuid"] as string;
    const how = fate.get(uuid);
    if (how === "silent") return "silent";
    if (how === "refused") return { ok: false as const, error: { code: "unknown_photo", message: "no photo", recoverable: false } };
    remembered.set(id, { state: "answered" });
    return { ok: true as const, payload: { uuid, filename: `${uuid}.NEF`, before: 0, after: p["rating"], ...(how === "gate" ? { write_error: "busy" } : {}) } };
  });
  plugin.handlers.set("write_status", (p) => ({ ok: true as const, payload: { commands: (p["ids"] as string[]).flatMap((id) => (remembered.has(id) ? [{ id, name: "set_rating", ...remembered.get(id) }] : [])) } }));
});

async function call(name: string, args: Json = {}): Promise<Json> {
  const def = TOOL_DEFS.find((d) => d.name === name);
  if (!def) throw new Error(name);
  return (await def.run(tools, def.schema.parse(args) as Json)).json;
}
const rate = (...uuids: string[]) => call("lr_set_rating", { uuids, rating: 3 });
const latest = async (): Promise<Json> => call("lr_get_write_status", { operation_id: ((await call("lr_get_write_status"))["operations"] as Json[])[0]?.["operation_id"] });
/** An engine that ended after its `n`th line. */
const cut = (n: number): void => writeFileSync(file, readFileSync(file, "utf8").split("\n").slice(0, n).join("\n") + "\n");
const lastId = (): string => foldJournal(readFileSync(file, "utf8")).at(-1)?.commands.at(-1)?.cmd as string;

it("tells a finished call photo by photo, and keeps nothing of a call that only reads", async () => {
  fate = new Map([["B", "refused"], ["C", "gate"]]);
  await rate("A", "B", "C");
  expect(await latest()).toMatchObject({ tool: "lr_set_rating", state: "finished", done: ["A"], failed: [{ uuid: "B", code: "UNKNOWN_PHOTO" }, { uuid: "C", code: "WRITE_FAILED" }], check: [], not_started: [], args: { uuids: ["A", "B", "C"], rating: 3 } });
  const lines = readFileSync(file, "utf8");
  await call("lr_get_write_status");
  await call("lr_list_snapshots", { uuid: "A" }).catch(() => undefined);
  expect(readFileSync(file, "utf8")).toBe(lines);
  expect(plugin.lines.filter((l) => l.includes('"keep":true'))).toHaveLength(3);
});

it("puts a photo without an answer in doubt until the plugin says how it went, and remembers that", async () => {
  fate = new Map([["B", "silent"]]);
  const running = rate("A", "B", "C").catch((err: unknown) => toToolError(err).code);
  await expect.poll(() => existsSync(file) && foldJournal(readFileSync(file, "utf8"))[0]?.commands.length).toBe(2);
  expect(await latest()).toMatchObject({ state: "running", done: ["A"], check: [{ uuid: "B", why: expect.stringContaining("still working") }], not_started: ["C"] });
  plugin.dropEventClient();
  expect(await running).toBe("BRIDGE_DISCONNECTED");
  await client.waitConnected(5000);
  expect(await latest()).toMatchObject({ state: "stopped", error: "BRIDGE_DISCONNECTED", done: ["A"], check: [{ uuid: "B", why: expect.stringContaining("may or may not") }], not_started: ["C"] });
  remembered.set(lastId(), { state: "failed", code: "BUSY" });
  expect(await latest()).toMatchObject({ failed: [{ uuid: "B", code: "BUSY" }], check: [] });
  remembered.clear(); // Lightroom restarted
  expect(await latest()).toMatchObject({ failed: [{ uuid: "B", code: "BUSY" }], check: [] });
});

it("tells after a restart what an engine that ended half way had done", async () => {
  await rate("A", "B", "C");
  cut(5); // the blank line before a call, start, A sent, A answered, B sent
  appendFileSync(file, '{"t":"answer","op":"cut o');
  engine();
  expect(await latest()).toMatchObject({ state: "interrupted", done: ["A"], check: [{ uuid: "B", why: expect.stringContaining("may have had more to do") }], not_started: ["C"] });
  expect((await call("lr_get_write_status"))["operations"]).toMatchObject([{ state: "interrupted", counts: { done: 1, failed: 0, check: 1, not_started: 1, no_write: 0 } }]);
  // The next call is not lost to the line cut off before it.
  await rate("D");
  expect((await call("lr_get_write_status"))["operations"]).toMatchObject([{ state: "finished", counts: { done: 1 } }, { state: "interrupted" }]);
});

it("calls a batch that ended in order with photos left partial, not finished (issue #329)", async () => {
  await recordWrites(journal, "t", { uuids: ["A", "B"] }, () => new Date(), async () => {
    observeCommand("a", "set_develop_settings", { photo_uuid: "A" })?.({ status: "set" });
    return { json: { photos: [{ uuid: "A", status: "set" }], not_yet: ["B"] } };
  });
  expect(await latest()).toMatchObject({ state: "partial", done: ["A"], not_started: ["B"] });
});

it("does not call a photo done when an answer without an error says otherwise", async () => {
  fate = new Map([["B", "silent"]]);
  const running = rate("A", "B").catch(() => undefined);
  await expect.poll(() => existsSync(file) && foldJournal(readFileSync(file, "utf8"))[0]?.commands.length).toBe(2);
  plugin.dropEventClient();
  await running;
  await client.waitConnected(5000);
  remembered.set(lastId(), { state: "answered", status: "failed" });
  expect(await latest()).toMatchObject({ done: ["A"], failed: [{ uuid: "B", code: "FAILED" }], check: [] });

  expect([{ status: "failed" }, { status: "skipped" }, { status: "changed_since" }, { status: "failed", code: "busy" }, { status: "a new word" }].map(problemOf)).toEqual(["FAILED", "SKIPPED", "CHANGED_SINCE", "BUSY", "A NEW WORD"]);
  expect([{ status: "set" }, { status: "unchanged" }, {}, null].map(problemOf)).toEqual([undefined, undefined, undefined, undefined]);

  // What the tool itself says of a photo counts too: read back and not taken, skipped, or in a list.
  await recordWrites(journal, "t", { uuids: ["A", "B", "C", "D"] }, () => new Date(), async () => {
    for (const uuid of ["A", "B", "C", "D"]) observeCommand(uuid, "set_develop_settings", { photo_uuid: uuid })?.({ status: "set" });
    return { json: { photos: [{ uuid: "A", status: "set" }, { uuid: "B", status: "not_taken" }], skipped: [{ uuid: "C", code: "VIDEO_NOT_SUPPORTED" }], not_found: ["D"] } };
  });
  expect(await latest()).toMatchObject({ done: ["A"], failed: [{ uuid: "B", code: "NOT_TAKEN" }, { uuid: "C", code: "VIDEO_NOT_SUPPORTED" }, { uuid: "D", code: "NOT_FOUND" }] });
});

it("sees a call that ends while Lightroom is asked", async () => {
  let release = (): void => undefined;
  const held = new Promise<void>((r) => (release = r));
  const rating = plugin.handlers.get("set_rating");
  plugin.handlers.set("set_rating", async (p, id) => {
    if (p["photo_uuid"] === "B") await held;
    return rating?.(p, id) ?? "silent";
  });
  const running = rate("A", "B", "C");
  await expect.poll(() => existsSync(file) && foldJournal(readFileSync(file, "utf8"))[0]?.commands.length).toBe(2);
  plugin.handlers.set("write_status", async () => {
    release();
    await running;
    return { ok: true as const, payload: { commands: [] } };
  });
  // The very call that asked: a second one would find the batch ended anyway.
  expect((await call("lr_get_write_status"))["operations"]).toMatchObject([{ state: "finished", counts: { done: 3, check: 0, not_started: 0 } }]);
});

it("answers within 3 seconds while the plugin is paused, and takes the late answer for the next call", async () => {
  await rate("A");
  cut(3); // the blank line, start, A sent
  let release: (r: never) => void = () => undefined;
  const request = client.request.bind(client);
  const spy = vi.spyOn(client, "request").mockImplementation(((name: string, ...rest: unknown[]) =>
    name === "write_status" ? new Promise((resolve) => (release = resolve)) : (request as (...a: unknown[]) => Promise<unknown>)(name, ...rest)) as never);
  const started = performance.now();
  const out = await call("lr_get_write_status");
  expect(performance.now() - started).toBeLessThan(3000);
  expect(out).toMatchObject({ operations: [{ counts: { check: 1 } }], notice: expect.stringContaining("within 2 seconds") });
  release({ commands: [{ id: lastId(), name: "set_rating", state: "answered" }] } as never);
  await expect.poll(() => foldJournal(readFileSync(file, "utf8"))[0]?.commands[0]?.state).toBe("done");
  spy.mockRestore();
});

it("does not wait for a connection that never comes to an end", async () => {
  engine(() => new Promise(() => undefined));
  const started = performance.now();
  expect(await call("lr_get_write_status")).toMatchObject({ ok: true, operations: [] });
  expect(performance.now() - started).toBeLessThan(3000);
});

it("answers from the journal when Lightroom cannot be reached", async () => {
  await rate("A", "B");
  cut(3);
  engine(() => Promise.reject(new Error("no Lightroom")));
  expect(await latest()).toMatchObject({ state: "interrupted", check: [{ uuid: "A" }], not_started: ["B"], notice: expect.stringContaining("could not be asked") });
});

it("refuses an unknown operation, and lists nothing before the first write", async () => {
  expect(await call("lr_get_write_status")).toEqual({ ok: true, operations: [], has_more: false, now: { lightroom: "connected", running: [], calls: [] } });
  await expect(call("lr_get_write_status", { operation_id: "x" })).rejects.toMatchObject({ code: "UNKNOWN_OPERATION" });
});

it("keeps the newest calls when tidied", () => {
  for (let i = 0; i < KEEP_OPERATIONS + 5; i++) {
    const w = journal.begin("t", { i }, ["A"], "2026-12-25T00:00:00.000Z");
    w.sent(`c${i}`, "set_rating", ["A"]);
    w.end("2026-12-25T00:00:01.000Z", { failed: [], not_started: [] });
  }
  journal.tidy();
  const kept = journal.read();
  expect([kept.length, kept[0]?.args, kept.at(-1)?.end?.at]).toEqual([KEEP_OPERATIONS, { i: 5 }, "2026-12-25T00:00:01.000Z"]);
});

it("finds the photos in every writing tool that names them", () => {
  expect(photosOf({ uuids: ["A", "A"], items: [{ uuid: "B" }], targets: { uuids: ["C"] }, uuid: "D" })).toEqual(["A", "D", "B", "C"]);
  expect([photosOf({ targets: "selected" }), photosOf(null)]).toEqual([[], []]);
});
