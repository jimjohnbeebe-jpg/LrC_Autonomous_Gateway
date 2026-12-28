// lr_show_photos and lr_add_to_collection's Quick Collection (GitHub issues #358, #374) through the Tools class against the
// simulated screen (helpers/lightroom-sim-show.ts), and the steps of `npm run show:check` on it.

import { beforeEach, describe, expect, it } from "vitest";
import { SHOW_CHECK } from "../src/devtools/show-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { FILE_DEFS } from "../src/mcp/defs-files.js";
import { PHOTO_DEFS } from "../src/mcp/defs-photos.js";
import { toToolError, type ToolError } from "../src/mcp/index.js";
import { showPhotos, type ShowPhotosArgs } from "../src/mcp/tools-show.js";
import { SimScreen } from "./helpers/lightroom-sim-show.js";
import { client, lr, plugin, sent, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
let screen: SimScreen;
/** Connects again to a Lightroom of this version. */
async function lightroom(version: string): Promise<void> {
  client.stop();
  lr.lrcVersion = version;
  client.start();
  await client.waitConnected(2000);
}
beforeEach(async () => {
  await lightroom("16.1");
  screen = new SimScreen(lr, plugin);
});

const show = async (args: ShowPhotosArgs) => (await tools.call(showPhotos, args)).json;
const fails = async (p: Promise<unknown>): Promise<ToolError> => p.then(() => { throw new Error("expected the call to fail"); }, toToolError);
const valid = (name: string, args: unknown) => [...PHOTO_DEFS, ...FILE_DEFS].find((d) => d.name === name)!.schema.safeParse(args).success;

describe("lr_show_photos", () => {
  it("opens a collection by name, selects, and its undo goes back", async () => {
    screen.selected = ["SIM-UUID"];
    screen.source = { kind: "folder", path: "D:\\Photos", name: "Photos" };
    const j = await show({ collection: "birds", uuids: ["SIM-LIB-3", "SIM-LIB-2"], view: "grid" });
    expect(sent("show_photos")).toEqual([{ uuids: ["SIM-LIB-3", "SIM-LIB-2"], source: { kind: "collection", id: 501 }, view: "grid" }]);
    expect(j).toMatchObject({ shown: 2, hidden: [], before: { sources: [{ kind: "folder" }], active: "SIM-UUID" }, after: { sources: [{ id: 501, name: "Birds" }], active: "SIM-LIB-3", selected_count: 2 } });
    expect(j["undo"]).toBe('To go back, call lr_show_photos with {"folder":"D:\\\\Photos","uuids":["SIM-UUID"],"view":"grid"}.');
    expect(j).not.toHaveProperty("warnings");
  });

  it("undo leaves nothing selected when nothing was", async () => {
    const j = await show({ uuids: ["SIM-LIB-2"], view: "grid" });
    const undo = JSON.parse(/with (\{.*?\})\./.exec(String(j["undo"]))?.[1] ?? "") as ShowPhotosArgs;
    expect(undo).toEqual({ source: "all_photographs", select_none: true, view: "grid" });
    expect(await show(undo)).toMatchObject({ after: { selected_count: 0 } });
    expect(screen.selected).toEqual([]);
    expect(valid("lr_show_photos", undo)).toBe(true);
    for (const args of [{ select_none: false }, { select_none: true, uuids: ["A"] }]) expect(valid("lr_show_photos", args)).toBe(false);
  });

  it("names hidden photos, and refuses with NOT_SHOWING when none is on show", async () => {
    screen.filtered.add("SIM-LIB-2");
    expect(await show({ uuids: ["SIM-LIB-2", "SIM-LIB-3"] })).toMatchObject({ shown: 1, hidden: [{ uuid: "SIM-LIB-2", why: "not_showing" }], hidden_note: expect.stringContaining("filter") });
    const e = await fails(show({ uuids: ["SIM-LIB-2"] }));
    expect(e.code).toBe("NOT_SHOWING");
    expect(e.message).toMatch(/had open and selected was put back/);
    expect(e.details).toMatchObject({ hidden: [{ uuid: "SIM-LIB-2" }], after: { active: "SIM-LIB-3" } });
  });

  it("names the Library filter that hides a photo, and does not blame one that is off", async () => {
    screen.filter = { filtersActive: true, minRating: 4, ratingOp: ">=" };
    const e = await fails(show({ uuids: ["SIM-LIB-2"] }));
    expect(e.message).toMatch(/not_showing: the Library filter hides it\. The filter lets through only: 4 stars or more\..*lr_set_library_filter with clear/);
    expect(e.details).toMatchObject({ library_filter: { on: true, shows_only: ["4 stars or more"] } });
    // In a source the call named, the photo may as well not be in it.
    expect((await fails(show({ collection: "birds", uuids: ["SIM-LIB-2"] }))).message).toMatch(/hides it, or it is not in what is open\. The filter/);
    // In All Photographs it is, named or not.
    const all = await fails(show({ source: "all_photographs", uuids: ["SIM-LIB-2"] }));
    expect(all.message).toMatch(/the Library filter hides it\. The filter/);
    expect(all.message).not.toMatch(/are looked for in All Photographs too/);
    screen.filter = { filtersActive: false };
    screen.filtered.add("SIM-LIB-2");
    expect(await show({ collection: "birds", uuids: ["SIM-LIB-2", "SIM-LIB-3"] })).toMatchObject({ hidden_note: "not_showing: it is not in what is open; no Library filter is on.", library_filter: { on: false } });
    expect(await show({ uuids: ["SIM-LIB-2", "SIM-LIB-3"] })).toMatchObject({ hidden_note: expect.stringContaining("Lightroom did not list it") });
  });

  it("does not name the filter for a photo under a closed stack, and says when the filter could not be read", async () => {
    const state = { module: "library", sources: [], uuids: [], selected_count: 0 };
    const answer = (why: string, more: object) => plugin.handlers.set("show_photos", () => ({ ok: true, payload: { before: state, after: state, shown: ["A"], hidden: [{ uuid: "B", why }], ...more } }));
    answer("collapsed_stack", { filter: { filtersActive: true, minRating: 4 } });
    const stack = await show({ uuids: ["A", "B"] });
    expect(stack["hidden_note"]).toBe("collapsed_stack: under the top photo of a closed stack.");
    expect(stack).not.toHaveProperty("library_filter");
    answer("not_showing", { filter_error: "closed" });
    expect(await show({ uuids: ["A", "B"] })).toMatchObject({ library_filter: null, hidden_note: "not_showing: a Library filter hides it, or it is not in what is open." });
  });

  it("sends the names a slider's panel may have, in the photo's pipeline; an unknown slider moves nothing", async () => {
    await show({ uuids: ["SIM-UUID"], panel: "exposure" });
    expect(sent("show_photos")).toEqual([{ uuids: ["SIM-UUID"], reveal: ["Exposure", "Exposure2012"] }]);
    await fails(show({ panel: "no_such" }));
    expect(sent("show_photos")).toHaveLength(1);
  });

  it("says what Lightroom did not do, and what cannot be opened again", async () => {
    screen.extra = { view_error: "no such view", reveal_error: "no", zoom_error: "z", selected: false };
    screen.source = { kind: "published_collection_set", name: "Web" };
    const j = await show({ view: "survey" });
    expect(j["warnings"]).toHaveLength(4);
    expect(j["undo"]).toMatch(/What was open \(Web\) can only be opened by the user/);
  });

  it("is refused while a session is open", async () => {
    await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    expect((await fails(show({ view: "grid" }))).code).toBe("SESSION_ALREADY_ACTIVE");
    expect(sent("show_photos")).toEqual([]);
  });

  it("takes one source, something to show, and a panel only in Develop", () => {
    for (const [args, good] of [[{}, false], [{ view: "grid" }, true], [{ source: "quick_collection" }, true], [{ source: "quick_collection", folder: "D:\\" }, false], [{ panel: "exposure" }, true], [{ panel: "exposure", view: "before_after" }, true], [{ panel: "exposure", view: "grid" }, false]] as const) {
      expect(valid("lr_show_photos", args), JSON.stringify(args)).toBe(good);
    }
  });
});

describe("lr_add_to_collection quick_collection", () => {
  it("adds and removes, lists what was sent and not found, and claims nothing about before", async () => {
    const out = (await tools.addToCollection({ quick_collection: true, uuids: ["SIM-UUID", "none"] })).json;
    expect(sent("quick_collection_photos")).toEqual([{ uuids: ["SIM-UUID", "none"], remove: false }]);
    expect(out).toMatchObject({ collection: { kind: "quick_collection" }, sent: ["SIM-UUID"], not_found: ["none"], note: expect.stringContaining("already in") });
    expect(out).not.toHaveProperty("unchanged");
    await tools.addToCollection({ quick_collection: true, uuids: ["SIM-UUID"], remove: true });
    expect([...screen.quick]).toEqual([]);
    expect(sent("collection_photos")).toEqual([]);
  });

  it("fails when Lightroom raised an error; takes one of the two", async () => {
    plugin.handlers.set("quick_collection_photos", () => ({ ok: true, payload: { sent: ["SIM-UUID"], not_found: [], write_error: "busy" } }));
    expect((await fails(tools.addToCollection({ quick_collection: true, uuids: ["SIM-UUID"] }))).code).toBe("WRITE_FAILED");
    expect(valid("lr_add_to_collection", { uuids: ["A"] })).toBe(false);
    expect(valid("lr_add_to_collection", { uuids: ["A"], collection_id: 1, quick_collection: true })).toBe(false);
  });
});

it("lr_add_to_collection quick_collection is refused before Lightroom 16.1, with nothing sent", async () => {
  await lightroom("16.0");
  expect((await fails(tools.addToCollection({ quick_collection: true, uuids: ["SIM-UUID"] }))).code).toBe("FEATURE_UNAVAILABLE");
  expect(sent("quick_collection_photos")).toEqual([]);
});

describe("npm run show:check", () => {
  async function check(): Promise<string[]> {
    const steps: Step[] = [];
    await SHOW_CHECK.steps({ tools, client, say: () => undefined, steps, photos: ["SIM-UUID", "SIM-LIB-2", "SIM-LIB-3"], prefix: "AVGshow", outDir: tmp });
    return steps.filter((s) => !s.ok).map((s) => `${s.step}: ${(s.detail as { wrong: string[] }).wrong.join("; ")}`);
  }

  it("puts the filter back in the cleanup when the answers to setting and restoring it were lost", async () => {
    screen.filter = { filtersActive: false, minRating: 0 };
    const real = plugin.handlers.get("set_view_filter")!;
    let lost = 2;
    plugin.handlers.set("set_view_filter", (p, id) => {
      if (lost === 0) return real(p, id);
      if (lost-- === 2) void real(p, id);
      return { ok: false, error: { code: "internal", message: "lost", recoverable: false } };
    });
    const c = { tools, client, say: () => undefined, steps: [] as Step[], photos: ["SIM-UUID", "SIM-LIB-2", "SIM-LIB-3"], prefix: "AVGshow", outDir: tmp };
    await SHOW_CHECK.steps(c);
    expect(screen.filter).toMatchObject({ filtersActive: true });
    expect(await SHOW_CHECK.cleanup!(c)).not.toMatch(/filter/);
    expect(screen.filter).toMatchObject({ filtersActive: false, minRating: 0 });
  });

  it("passes on a Lightroom that does as asked", async () => {
    plugin.handlers.set("search_photos", () => ({ ok: true, payload: { count: 1, photos: [{ uuid: "SIM-UUID", local_id: 1, filename: "x.JPG", path: "D:\\Photos\\x.JPG" }] } }));
    screen.filter = { filtersActive: false, minRating: 0 };
    expect(await check()).toEqual([]);
  });

  it("fails when Lightroom does not take a view, and when the Quick Collection ignores a photo", async () => {
    plugin.handlers.set("search_photos", () => ({ ok: true, payload: { count: 1, photos: [{ uuid: "SIM-UUID", local_id: 1, filename: "x.JPG", path: "D:\\Photos\\x.JPG" }] } }));
    screen.extra = { view_error: "no such view" };
    screen.quick.add = function (this: Set<string>) { return this; };
    expect((await check()).join("\n")).toMatch(/no warnings[\s\S]*the two are in it[\s\S]*all taken/);
  });
});
