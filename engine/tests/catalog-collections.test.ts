// GitHub issue #309 group 1: lr_edit_collection, lr_list_collections for one collection, lr_delete_collection's
// collection_set, and the decoder that reads a smart collection's rules back as filters (library\search-rules.ts).
// The plugin's commands are stand-ins set here; the Lua side is plugin\spec\CollectionTree_spec.lua, and what
// Lightroom does is Jim's to check.

import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeError, type CommandName } from "../src/bridge/index.js";
import { filtersOf, rulesMatch, searchCriteria, type SearchFilters } from "../src/library/index.js";
import { CATALOG_DEFS } from "../src/mcp/defs-catalog.js";
import { ORGANIZE_DEFS } from "../src/mcp/defs-organize.js";
import { toToolError, type ToolError } from "../src/mcp/index.js";
import { editCollection } from "../src/mcp/tools-collection-edit.js";
import { deleteCollection } from "../src/mcp/tools-collections.js";
import { listCollections } from "../src/mcp/tools-catalog.js";
import { client, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
afterEach(() => vi.restoreAllMocks());

const fails = async (p: Promise<unknown>): Promise<ToolError> => p.then(() => Promise.reject(new Error("expected the call to fail")), toToolError);
const ok = (payload: unknown) => ({ ok: true as const, payload });
/** The rules as the plugin sends them (CollectionEdit.lua plain): every key a string. */
const saved = (f: SearchFilters, more: Record<string, unknown> = {}) => ({ ...Object.fromEntries(searchCriteria(f).map((c, i) => [String(i + 1), c])), combine: "intersect", ...more });
const takes = (tool: string, args: unknown): boolean => [...CATALOG_DEFS, ...ORGANIZE_DEFS].find((d) => d.name === tool)?.schema.safeParse(args).success === true;

type Held = { local_id: number; name: string; set_path?: string; smart: boolean; photo_count: number; search_description?: unknown };
/** A plugin that holds `c` and takes edits, except those `drops` names. */
function hold(c: Held, drops: string[] = []): Held {
  plugin.handlers.set("get_collection", () => ok({ ...c }));
  plugin.handlers.set("edit_collection", (p) => {
    const before = { ...c };
    if (p["new_name"] !== undefined && !drops.includes("name")) c.name = String(p["new_name"]);
    if (p["parent_path"] !== undefined && !drops.includes("set")) {
      delete c.set_path;
      if (p["parent_path"] !== "") c.set_path = String(p["parent_path"]);
    }
    if (p["criteria"] !== undefined && !drops.includes("rules")) c.search_description = Object.fromEntries([...(p["criteria"] as unknown[]).map((r, i) => [String(i + 1), r]), ["combine", "intersect"]]);
    return ok({ before, after: { ...c } });
  });
  return c;
}
const smart = (search_description: unknown): Held => ({ local_id: 502, name: "Five stars", set_path: "Best / 2026", smart: true, photo_count: 1, search_description });
const regular = (): Held => ({ local_id: 501, name: "Birds", smart: false, photo_count: 2 });

describe("a saved description read back as filters", () => {
  const cases: SearchFilters[] = [
    { filename: "_OZ8", keywords: ["bird", "heron"], rating: 0, start_date: "2026-03-01", end_date: "2026-03-31" },
    { camera: "Z 8", lens: "FE 24-70mm", iso: 400, focal_length: 50, flag: "none", color_label: "none", edited: false, file_type: "DNG" },
    { start_date: "2026-03-01", flag: "reject", edited: true, color_label: "purple" },
    { end_date: "2026-12-31" },
  ];
  it.each(cases)("gives back the filters it was made from: %j", (f) => expect(filtersOf(saved(f))).toEqual(f));

  it("allows what Lightroom may write differently", () => {
    expect(filtersOf({ "2": { criteria: "rating", operation: "==", value: "5", value2: 0 }, "1": { criteria: "hasAdjustments", operation: "isTrue" } })).toEqual({ edited: true, rating: 5 });
    expect(filtersOf({ "1": { criteria: "captureTime", operation: "in", value: "2026-03-01T00:00:00", value2: "2026-03-02", value_units: "days" }, combine: "intersect" })).toEqual({ start_date: "2026-03-01", end_date: "2026-03-02" });
    expect(filtersOf({ criteria: "rating", operation: "==", value: 2 })).toEqual({ rating: 2 });
    expect(rulesMatch({ "1": { criteria: "pick", operation: "==", value: 1 }, "2": { criteria: "rating", operation: "==", value: 5 } }, searchCriteria({ rating: 5, flag: "pick" }))).toBe(true);
  });

  const one = (r: Record<string, unknown>, more = {}) => ({ "1": { criteria: "rating", operation: "==", value: 5, ...r }, combine: "intersect", ...more });
  it.each([
    ["any of", one({}, { combine: "union" })],
    ["none of", one({}, { combine: "exclude" })],
    ["a nested group", one({}, { "2": one({}) })],
    ["another operation", one({ operation: ">=" })],
    ["a range", one({ operation: "in", value2: 5 })],
    ["an unknown criterion", one({ criteria: "copyname", value: "x" })],
    ["a value no filter takes", one({ value: 7 })],
    ["an unknown field", one({ extra: 1 })],
    ["the same field twice", one({}, { "2": { criteria: "rating", operation: "==", value: 4 } })],
    ["a relative date", one({ criteria: "captureTime", operation: "inLast", value: 90, value_units: "days" })],
    ["a custom label", one({ criteria: "labelColor", value: "custom" })],
    ["keywords by words", one({ criteria: "keywords", operation: "words", value: "bird" })],
    ["no rule", []],
    ["not a table", "nil"],
  ])("does not express %s", (_what, description) => expect(filtersOf(description)).toBeNull());
});

describe("lr_list_collections for one collection", () => {
  it("adds a smart one's rules as filters, or the raw description when they cannot say it", async () => {
    const c = hold(smart(saved({ rating: 5 })));
    const out = await tools.call(listCollections, { collection: "five stars" });
    expect(sent("get_collection")).toEqual([{ collection_id: 502 }]);
    expect(out.json).toMatchObject({ count: 1, collections: [{ id: 502, name: "Five stars", set: "Best / 2026", smart: true, editable: true, rules: { rating: 5 } }] });
    c.search_description = saved({ rating: 5 }, { combine: "union" });
    const raw = ((await tools.call(listCollections, { collection_id: 502 })).json["collections"] as Array<Record<string, unknown>>)[0];
    expect(raw).toMatchObject({ editable: false, search_description: { combine: "union" } });
    expect(raw).not.toHaveProperty("rules");
    expect(takes("lr_list_collections", { collection: "a", collection_id: 1 })).toBe(false);
  });
});

describe("lr_edit_collection", () => {
  it("renames and moves, and says how to put it back", async () => {
    hold(regular());
    const out = await tools.call(editCollection, { collection: "Birds", new_name: "Owls", move_to: "Best/2026" });
    expect(sent("edit_collection")).toEqual([{ collection_id: 501, new_name: "Owls", parent_path: "Best/2026" }]);
    expect(out.json).toEqual({
      id: 501,
      before: { name: "Birds", set: null },
      after: { name: "Owls", set: "Best/2026" },
      undo: 'To put it back, call lr_edit_collection with collection_id 501, new_name "Birds", move_to "/".',
    });
  });

  it("takes / as the top level, and an empty move_to a client filled in as none", async () => {
    hold(regular());
    await tools.call(editCollection, { collection_id: 501, new_name: "Owls", move_to: "" });
    await fails(tools.call(editCollection, { collection_id: 501, move_to: "/", new_name: "Owls", rules: { rating: 4 } }));
    expect(sent("edit_collection")).toEqual([{ collection_id: 501, new_name: "Owls" }]);
    expect(takes("lr_edit_collection", { collection_id: 501, move_to: "" })).toBe(false);
  });

  it("replaces a smart collection's rules, before and after as filters", async () => {
    hold(smart(saved({ rating: 5 })));
    const out = await tools.call(editCollection, { collection_id: 502, rules: { flag: "pick", rating: 4 } });
    expect(out.json).toMatchObject({ before: { rules: { rating: 5 } }, after: { rules: { rating: 4, flag: "pick" } }, undo: expect.stringContaining("the `rules` in `before`") });
    expect(sent("edit_collection")).toMatchObject([{ expect_rules: saved({ rating: 5 }) }]); // the plugin refuses when they changed since
  });

  it("calls more keywords than a call takes not editable, since the undo could not send them", () => {
    const words = (n: number) => saved({ keywords: Array.from({ length: n }, (_, i) => `k${i}`) });
    expect(filtersOf(words(50))?.keywords).toHaveLength(50);
    expect(filtersOf(words(51))).toBeNull();
  });

  it("refuses rules on a regular collection, over rules it could not put back, and none", async () => {
    hold(regular());
    expect((await fails(tools.call(editCollection, { collection_id: 501, rules: { rating: 1 } }))).code).toBe("NOT_SMART");
    hold(smart(saved({ rating: 5 }, { combine: "union" })));
    const e = await fails(tools.call(editCollection, { collection_id: 502, rules: { rating: 1 } }));
    expect(e.code).toBe("RULES_NOT_EDITABLE");
    expect(e.details).toMatchObject({ search_description: { combine: "union" } });
    expect((await fails(tools.call(editCollection, { collection_id: 502, rules: {} }))).code).toBe("BAD_ARGUMENTS");
    expect(sent("edit_collection")).toEqual([]);
    await tools.call(editCollection, { collection_id: 502, new_name: "Any" }); // a rename leaves such rules alone
  });

  it("fails naming what Lightroom did not take, with before and after", async () => {
    hold(smart(saved({ rating: 5 })), ["set", "rules"]);
    const e = await fails(tools.call(editCollection, { collection_id: 502, new_name: "Four", move_to: "/", rules: { rating: 4 } }));
    expect(e.code).toBe("EDIT_NOT_TAKEN");
    expect(e.details).toMatchObject({ not_taken: ["set", "rules"], before: { name: "Five stars" }, after: { name: "Four", set: "Best / 2026", rules: { rating: 5 } } });
  });

  it("does not call an edit it could not read back, or that got no answer, not done", async () => {
    const c = hold(regular());
    plugin.handlers.set("edit_collection", () => ok({ before: c, after_error: "boom" }));
    const e = await fails(tools.call(editCollection, { collection_id: 501, new_name: "Owls" }));
    expect(e).toMatchObject({ code: "EDIT_NOT_CONFIRMED", details: { after: null, maybe_written: true } });
    const real = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation(((name: CommandName, payload: never, options?: { timeoutMs?: number }) =>
      name === "edit_collection" ? Promise.reject(new BridgeError("timeout", "no response", true, name)) : real(name, payload, options)) as typeof client.request);
    const t = await fails(tools.call(editCollection, { collection_id: 501, new_name: "Owls" }));
    expect(t).toMatchObject({ code: "BRIDGE_TIMEOUT", message: expect.stringContaining("may still change"), details: { maybe_written: true } });
  });

  it("checks its arguments", () => {
    const id = { collection_id: 1 };
    for (const a of [id, { new_name: "x" }, { ...id, collection: "y", new_name: "x" }, { ...id, new_name: "a/b" }, { ...id, new_name: " " }, { ...id, rules: { stars: 3 } }]) expect(takes("lr_edit_collection", a), JSON.stringify(a)).toBe(false);
    for (const a of [{ ...id, move_to: "/" }, { collection: "y", rules: { rating: 3 } }]) expect(takes("lr_edit_collection", a), JSON.stringify(a)).toBe(true);
  });
});

describe("lr_delete_collection of a set", () => {
  const gone = {
    path: "Trips",
    sets: ["Trips", "Trips / 2026"],
    by_hand: [] as string[],
    collections: [
      { local_id: 7, name: "Rome", set_path: "Trips / 2026", smart: false, photo_count: 1, member_uuids: ["U1"], members_truncated: false },
      { local_id: 8, name: "Best", set_path: "Trips", smart: true, photo_count: 3, search_description: saved({ rating: 5 }) },
    ],
  };

  it("sends the path and delete_contents, and returns what makes every collection again", async () => {
    plugin.handlers.set("delete_collection_set", () => ok({ ...gone, remaining: { collections: [], sets: [] } }));
    expect((await fails(tools.call(deleteCollection, { collection_set: "Trips", confirm: false }))).code).toBe("CONFIRM_REQUIRED");
    const out = await tools.call(deleteCollection, { collection_set: "Trips", delete_contents: true, confirm: true });
    expect(sent("delete_collection_set")).toEqual([{ path: "Trips", delete_contents: true }]);
    expect(out.json).toMatchObject({ deleted: true, before: { set: "Trips", sets: gone.sets, collections: [{ id: 7, member_uuids: ["U1"] }, { id: 8, rules: { rating: 5 } }] } });
  });

  it("names in undo the sets the tools cannot make again", async () => {
    const undo = async (more: Record<string, unknown>) => {
      plugin.handlers.set("delete_collection_set", () => ok({ ...gone, remaining: { collections: [], sets: [] }, ...more }));
      return (await tools.call(deleteCollection, { collection_set: "Trips", delete_contents: true, confirm: true })).json["undo"];
    };
    expect(await undo({})).not.toContain("ask the user");
    expect(await undo({})).toContain("saved web");
    const some = await undo({ by_hand: ["Trips / Italy / Rome"] });
    expect(some).toContain('make these sets in Lightroom, which no tool can (no collection in them, or a "/" in their own name): "Trips / Italy / Rome".');
    expect(some).toContain("lr_edit_collection with move_to");
    expect(await undo({ by_hand: ["Trips"], collections: [] })).not.toContain("lr_create_collection");
  });

  it("passes the plugin's refusal of a set that is not empty on", async () => {
    plugin.handlers.set("delete_collection_set", () => ({ ok: false, error: { code: "set_not_empty", message: "Trips holds 2 collections and 1 collection sets", recoverable: false } }));
    const e = await fails(tools.call(deleteCollection, { collection_set: "Trips", confirm: true }));
    expect(sent("delete_collection_set")).toEqual([{ path: "Trips", delete_contents: false }]);
    expect(e).toMatchObject({ code: "SET_NOT_EMPTY", message: expect.stringContaining("2 collections") });
  });

  it("tells a partial deletion, one that did nothing and one it could not read back apart", async () => {
    const answer = async (more: Record<string, unknown>) => {
      plugin.handlers.set("delete_collection_set", () => ok({ ...gone, ...more }));
      const e = await fails(tools.call(deleteCollection, { collection_set: "Trips", delete_contents: true, confirm: true }));
      expect(e).toMatchObject({ code: "SET_NOT_DELETED", details: { before: { collections: [{ id: 7 }, { id: 8 }] } } });
      return e.message;
    };
    expect(await answer({ remaining: { collections: [8], sets: ["Trips"] } })).toContain("1 of its 2 collections and 1 of 2 sets");
    const none = await answer({ remaining: { collections: [7, 8], sets: gone.sets }, write_error: "boom" });
    expect(none).toContain("everything in it are still there. Lightroom raised: boom.");
    expect(await answer({ after_error: "nope" })).toContain("could not be read back (nope)");
  });

  it("takes one way to name the target", () => {
    expect(takes("lr_delete_collection", { collection_set: "Trips", collection_id: 1, confirm: true })).toBe(false);
    expect(takes("lr_delete_collection", { confirm: true })).toBe(false);
    expect(takes("lr_delete_collection", { collection_set: "Trips", confirm: true })).toBe(true);
  });
});
