// GitHub issue #309 group 4: the write journal and lr_get_write_status, against a fake plugin (the Lua side is plugin\spec\Writes_spec.lua).

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { KEEP_OPERATIONS, WriteJournal, foldJournal } from "../src/log/index.js";
import { TOOL_DEFS, Tools, toToolError } from "../src/mcp/index.js";
import { photosOf } from "../src/mcp/write-record.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

type Json = Record<string, unknown>;
let file: string;
let journal: WriteJournal;
let tools: Tools;
/** What the plugin remembers, by command id. */
let remembered: Map<string, { state: string; code?: string }>;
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
    remembered.set(id, { state: "done" });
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
  cut(4); // start, A sent, A answered, B sent
  appendFileSync(file, '{"t":"answer","op":"cut o');
  engine();
  expect(await latest()).toMatchObject({ state: "interrupted", done: ["A"], check: [{ uuid: "B", why: expect.stringContaining("may have had more to do") }], not_started: ["C"] });
  expect((await call("lr_get_write_status"))["operations"]).toMatchObject([{ state: "interrupted", counts: { done: 1, failed: 0, check: 1, not_started: 1, no_write: 0 } }]);
});

it("answers from the journal when Lightroom cannot be reached", async () => {
  await rate("A", "B");
  cut(2);
  engine(() => Promise.reject(new Error("no Lightroom")));
  expect(await latest()).toMatchObject({ state: "interrupted", check: [{ uuid: "A" }], not_started: ["B"], notice: expect.stringContaining("could not be asked") });
});

it("refuses an unknown operation, and lists nothing before the first write", async () => {
  expect(await call("lr_get_write_status")).toEqual({ ok: true, operations: [], has_more: false });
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
