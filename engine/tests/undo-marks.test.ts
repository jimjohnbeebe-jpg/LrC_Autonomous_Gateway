// lr_undo_marks (GitHub issue #418) and protection_mode skip_marked_photos (issue #419), with the write journal, against a
// stand-in of the plugin (helpers\marks-sim.ts).

import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runUndoSteps, type UndoCheck } from "../src/devtools/undo-marks-steps.js";
import { IntentLibrary } from "../src/intents/index.js";
import { WriteJournal, type JournalMark, type JournalOperation } from "../src/log/index.js";
import { TOOL_DEFS, Tools, toToolError } from "../src/mcp/index.js";
import { undoMarks } from "../src/mcp/tools-undo-marks.js";
import { planUndo } from "../src/mcp/undo-marks-plan.js";
import { marksOf } from "../src/mcp/write-record.js";
import { PreviewService } from "../src/preview/index.js";
import { installMarks, labelled, type Held } from "./helpers/marks-sim.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

type Json = Record<string, unknown>;
const MAIN = "D:\\Photos\\Main.lrcat";
const SKIP = { protection_mode: "skip_marked_photos" };
let tools: Tools;
let held: Map<string, Held>;
let silent: Set<string>;
let catalog: string;
let now: Date;

/** An engine run on the same journal. */
function engine(): void {
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined), journal: new WriteJournal(path.join(tmp, "writes.jsonl")), now: () => now });
}

beforeEach(async () => {
  [catalog, now] = [MAIN, new Date("2026-12-28T12:00:00Z")];
  ({ held, silent } = installMarks(plugin, ["A", "B", "C"], () => catalog));
  await client.waitConnected(2000);
  const hello = client.hello() as NonNullable<ReturnType<typeof client.hello>>;
  vi.spyOn(client, "hello").mockImplementation(() => ({ ...hello, catalog_path: catalog }));
  engine();
});

async function call(name: string, args: Json = {}): Promise<Json> {
  const def = TOOL_DEFS.find((d) => d.name === name)!;
  try {
    return (await def.run(tools, def.schema.parse(args) as Json)).json;
  } catch (err) {
    const e = toToolError(err);
    return { code: e.code, message: e.message, ...(e.details as Json) };
  }
}
const undo = (...operation_ids: unknown[]): Promise<Json> => call("lr_undo_marks", { operation_ids });
const at = (uuid: string): Held => held.get(uuid)!;

describe("lr_undo_marks", () => {
  it("puts back what the call wrote, and keeps and lists what the user changed since", async () => {
    at("B").rating = 1;
    const { operation_id } = await call("lr_set_rating", { uuids: ["A", "B", "C"], rating: 4 });
    at("C").rating = 5;
    expect(await undo(operation_id)).toMatchObject({
      undone: [operation_id],
      photos: [{ uuid: "A", marks: [{ field: "rating", from: 4, to: 0 }] }, { uuid: "B", marks: [{ field: "rating", from: 4, to: 1 }] }],
      kept: [{ uuid: "C", field: "rating", current: 5, left: 4 }],
      unknown: [],
      failed: [],
    });
    expect(["A", "B", "C"].map((u) => at(u).rating)).toEqual([0, 1, 5]);
  });

  it("undoes a cull of several calls in one, after a restart, and says so again without writing", async () => {
    Object.assign(at("A"), labelled("Client"));
    const ops = [
      await call("lr_set_flag", { uuids: ["A", "B"], flag: "pick" }),
      await call("lr_set_rating", { uuids: ["A"], rating: 3 }),
      await call("lr_set_rating", { uuids: ["A"], rating: 4 }),
      await call("lr_set_color_label", { uuids: ["A"], label: "red" }),
    ].map((j) => j["operation_id"]);
    engine();
    const out = await undo(...ops);
    expect((out["photos"] as Json[])[0]).toMatchObject({ uuid: "A", marks: [{ field: "flag", from: "pick", to: "none" }, { field: "rating", from: 4, to: 0 }, { field: "label", from: "red", to: "Client" }] });
    expect(at("A")).toEqual({ rating: 0, flag: 0, label: "white", label_text: "Client" });
    expect(await undo(...ops)).toMatchObject({ photos: [], kept: [], already_back: 4 });
  });

  it("puts the marks on again when the undo itself is undone", async () => {
    const { operation_id } = await call("lr_set_color_label", { uuids: ["A"], label: "blue" });
    const back = await undo(operation_id);
    expect(at("A").label).toBe("none");
    await undo(back["operation_id"]);
    expect(at("A")).toMatchObject({ label: "blue", label_text: "Blue" });
  });

  it("refuses in another catalog, and calls that are not marks or not kept", async () => {
    const { operation_id } = await call("lr_set_rating", { uuids: ["A"], rating: 4 });
    catalog = "D:\\Photos\\Other.lrcat";
    const wrong = await undo(operation_id);
    expect(wrong["code"]).toBe("WRONG_CATALOG");
    expect(wrong["message"]).toContain(MAIN);
    expect(at("A").rating).toBe(4);
    catalog = MAIN;
    expect(await undo("gone")).toMatchObject({ code: "UNKNOWN_OPERATION" });
    expect(plugin.received.filter((r) => r.name === "undo_marks")).toEqual([]);
  });

  it("lists a photo Lightroom never answered for, and undoes the others", async () => {
    silent.add("B");
    const running = call("lr_set_rating", { uuids: ["A", "B"], rating: 4 });
    await expect.poll(() => plugin.received.filter((r) => r.name === "set_rating").length).toBe(2);
    plugin.dropEventClient();
    const stopped = await running;
    expect(stopped).toMatchObject({ code: "BRIDGE_DISCONNECTED", operation_id: expect.any(String) });
    await client.waitConnected(5000);
    expect(await undo(stopped["operation_id"])).toMatchObject({ photos: [{ uuid: "A" }], unknown: [{ uuid: "B", why: expect.stringContaining("never answered set_rating") }] });
    expect(at("A").rating).toBe(0);
  });

  it("takes only the photos named, and refuses on a plugin without the command with one answer", async () => {
    const { operation_id } = await call("lr_set_rating", { uuids: ["A", "B"], rating: 4 });
    await call("lr_undo_marks", { operation_ids: [operation_id], uuids: ["B"] });
    expect([at("A").rating, at("B").rating]).toEqual([4, 0]);
    plugin.handlers.delete("undo_marks");
    expect(await undo(operation_id)).toMatchObject({ code: "FEATURE_UNAVAILABLE" });
    expect(at("A").rating).toBe(4);
  });
});

describe("lr_undo_marks, after the review of PR 447", () => {
  it("goes on where the time limit stopped it, and looks at every photo again once anything else was written", async () => {
    const { operation_id } = await call("lr_set_rating", { uuids: ["A", "B", "C"], rating: 4 });
    const asked = (): unknown[] => plugin.received.filter((r) => r.name === "undo_marks").map((r) => (r.payload as Json)["photo_uuid"]);
    const once = (): Promise<{ json: Json }> => {
      let t = 0; // each look at the clock is a second: one photo a call
      return tools.call((ctx, a: { operation_ids: string[] }) => undoMarks(ctx, a, { now: () => (t += 1000), ms: 500 }), { operation_ids: [operation_id as string] });
    };
    expect((await once()).json).toMatchObject({ photos: [{ uuid: "A" }], not_yet: ["B", "C"] });
    engine(); // the journal knows, not this engine run
    expect((await once()).json).toMatchObject({ photos: [{ uuid: "B" }], not_yet: ["C"], done_before: 1 });
    const last = (await once()).json;
    expect(last).toMatchObject({ photos: [{ uuid: "C" }], done_before: 2 });
    expect(last).not.toHaveProperty("not_yet");
    expect(asked()).toEqual(["A", "B", "C"]);
    expect(await undo(operation_id)).toMatchObject({ photos: [], already_back: 3 });
  });

  it("lists a photo whose command was cut off by an engine stop and settled later", async () => {
    const journal = new WriteJournal(path.join(tmp, "writes.jsonl"));
    const w = journal.begin("lr_set_rating", { uuids: ["A"], rating: 4 }, ["A"], now.toISOString(), () => MAIN);
    w.sent("c1", "set_rating", ["A"]);
    journal.settle(w.op, "c1", "done");
    expect(await undo(w.op)).toMatchObject({ photos: [], unknown: [{ uuid: "A", why: expect.stringContaining("never answered set_rating") }] });
  });

  it("leaves the user's rating alone when the write itself failed", async () => {
    plugin.handlers.set("set_rating", (p) => ((at("A").rating = 3), { ok: true, payload: { uuid: p["photo_uuid"], before: 0, after: 3, write_error: "the catalog stayed busy" } }));
    const { operation_id } = await call("lr_set_rating", { uuids: ["A"], rating: 4 });
    expect(await undo(operation_id)).toMatchObject({ photos: [], kept: [], unknown: [] });
    expect(at("A").rating).toBe(3);
  });

  it("puts down what was asked, not what the user set right after, and trusts no read-back of a failed write", () => {
    const rated = (answer: Json): JournalMark[] => marksOf("set_rating", { photo_uuid: "A", rating: 4 }, { uuid: "A", before: 0, ...answer });
    expect(rated({ after: 4 })).toEqual([{ uuid: "A", field: "rating", before: 0, after: 4 }]);
    expect(rated({ after: 3 })).toEqual([{ uuid: "A", field: "rating", before: 0, after: 4 }]);
    expect(rated({ after: 0 })).toEqual([]);
    expect(rated({ after: 3, write_error: "x" })).toEqual([]);
    expect(rated({ after: 4, write_error: "x" })).toEqual([{ uuid: "A", field: "rating", before: 0 }]);
    const undone = marksOf("undo_marks", { photo_uuid: "A", marks: [{ field: "flag", left: 1, to: 0 }] }, { uuid: "A", marks: [{ field: "flag", status: "restored", before: 1, after: -1 }] });
    expect(undone).toEqual([{ uuid: "A", field: "flag", before: 1, after: 0 }]);
  });
});

describe("planUndo", () => {
  const op = (id: string, ...marks: JournalMark[]): JournalOperation => ({ op: id, at: "", engine: "e", tool: "lr_set_rating", args: {}, photos: [], commands: [{ cmd: id, name: "set_rating", photos: ["A"], state: "done", marks }], end: null });
  const rated = (before: number, after?: number): JournalMark => ({ uuid: "A", field: "rating", before, ...(after !== undefined ? { after } : {}) });

  it("goes back only as far as the user's own change between two calls", () => {
    expect(planUndo([op("1", rated(0, 3)), op("2", rated(4, 5))]).photos.get("A")).toEqual([{ field: "rating", left: 5, to: 4 }]);
    expect(planUndo([op("1", rated(0, 3)), op("2", rated(3, 5))]).photos.get("A")).toEqual([{ field: "rating", left: 5, to: 0 }]);
  });

  it("has nothing to do where the calls ended at the value they began with, and names a value it cannot trust", () => {
    expect(planUndo([op("1", rated(0, 3)), op("2", rated(3, 0))]).photos.size).toBe(0);
    expect(planUndo([op("1", rated(2))]).unknown).toEqual([{ uuid: "A", why: expect.stringContaining("it was 2") }]);
  });
});

describe("skip_marked_photos", () => {
  it("leaves a photo with any mark of the user's alone, for all three tools, and lists its marks", async () => {
    at("A").rating = 2;
    Object.assign(at("B"), labelled("Client"));
    const passed = { failed: [], photos: [expect.objectContaining({ uuid: "C" })], ...SKIP };
    expect(await call("lr_set_flag", { uuids: ["A", "B", "C"], flag: "pick", ...SKIP })).toMatchObject({ ...passed, passed_over: [{ uuid: "A", current: "none", marks: { rating: 2, flag: "none", label: "none" } }, { uuid: "B", marks: { label: "white" } }] });
    expect(await call("lr_set_rating", { uuids: ["A", "B", "C"], rating: 5, ...SKIP })).toMatchObject({ ...passed, passed_over: [{ uuid: "A" }, { uuid: "B" }] });
    expect(await call("lr_set_color_label", { uuids: ["A", "B", "C"], label: "red", ...SKIP })).toMatchObject({ ...passed, passed_over: [{ uuid: "A" }, { uuid: "B" }] });
    expect(at("A")).toEqual({ rating: 2, flag: 0, ...labelled("") });
    expect(at("C")).toEqual({ rating: 5, flag: 1, ...labelled("Red") });
  });

  it("takes LrC-AVG's flag for the user's once the user changed it, after 12 hours, in another catalog, or when it was set without the mode", async () => {
    const rate = async (uuid: string): Promise<boolean> => "passed_over" in (await call("lr_set_rating", { uuids: [uuid], rating: 3, ...SKIP }));
    await call("lr_set_flag", { uuids: ["A", "B"], flag: "pick", ...SKIP });
    await call("lr_set_flag", { uuids: ["C"], flag: "pick" });
    at("A").flag = -1;
    expect([await rate("A"), await rate("C")]).toEqual([true, true]);
    now = new Date("2026-12-29T00:00:01Z");
    expect(await rate("B")).toBe(true);
    now = new Date("2026-12-28T23:59:59Z");
    catalog = "D:\\Photos\\Other.lrcat";
    expect(await rate("B")).toBe(true);
    catalog = MAIN;
    engine();
    expect(await rate("B")).toBe(false);
  });

  it("writes nothing on a plugin that does not know the mode", async () => {
    plugin.handlers.delete("mark_unmarked");
    expect(await call("lr_set_rating", { uuids: ["A"], rating: 3, ...SKIP })).toMatchObject({ photos: [], failed: [{ uuid: "A", code: "FEATURE_UNAVAILABLE" }] });
    expect(at("A").rating).toBe(0);
    expect(plugin.received.some((r) => r.name === "set_rating")).toBe(false);
  });
});

describe("audit:check -- --marks, the undo steps", () => {
  const steps = async (): Promise<UndoCheck["steps"]> => {
    Object.assign(at("A"), { rating: 1, flag: -1 });
    Object.assign(at("C"), labelled("AVG custom label"));
    const c: UndoCheck = {
      tools, say: () => undefined, steps: [], photos: { marked: "A", fresh: "B", custom: "C" }, race: async () => undefined,
      asUser: async (photo_uuid, rating) => void (await client.request("set_rating", { photo_uuid, rating })),
      elsewhere: (photo_uuid) => client.request("undo_marks", { photo_uuid, catalog: "C:\\other.lrcat", marks: [{ field: "rating", left: 4, to: 0 }] }).then(() => "written", (err: unknown) => String((err as { code?: unknown }).code)),
    };
    await runUndoSteps(c);
    return c.steps;
  };

  it("pass with a plugin that does as asked", async () => {
    const all = await steps();
    expect(all.filter((s) => !s.ok)).toEqual([]);
    expect(all).toHaveLength(5);
  });

  it("fail with a plugin that puts everything back, the user's changes too", async () => {
    plugin.handlers.set("undo_marks", (p) => {
      for (const m of p["marks"] as Json[]) if (m["field"] !== "label") Object.assign(at(p["photo_uuid"] as string), { [m["field"] as string]: m["to"] });
      return { ok: true, payload: { uuid: p["photo_uuid"], marks: [] } };
    });
    expect((await steps()).map((s) => s.ok)).toEqual([true, false, false, false, false]);
  });
});
