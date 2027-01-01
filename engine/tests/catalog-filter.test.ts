// lr_set_library_filter, library_filter and the filmstrip scope of lr_get_selected_photos (GitHub issues #375, #370)
// against a simulated filter, and the steps of `npm run filter:check` on it. The plugin's side is plugin\spec\ViewFilter_spec.lua.

import { beforeEach, describe, expect, it } from "vitest";
import { FILTER_CHECK, setLaterMs } from "../src/devtools/filter-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { toToolError, type ToolError } from "../src/mcp/errors.js";
import { PHOTO_DEFS } from "../src/mcp/defs-photos.js";
import { getCatalogInfo } from "../src/mcp/tools-photos.js";
import { filterWords, setLibraryFilter, type SetFilterArgs } from "../src/mcp/view-filter.js";
import { client, lr, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";
import { logDir as tmp } from "./helpers/session-harness.js";

useSyncHarness();

const ok = (payload: unknown) => ({ ok: true as const, payload });
/** As probe P13 read it with no filter on. */
const NONE = { pick: "<nil>", edit: "<nil>", whichCopies: "<nil>", stack: "<nil>", export: "<nil>", likes: "<nil>", comments: "<nil>", ratingOp: ">=", label1: false, label2: false, label3: false, label4: false, label5: false, noLabel: false, customLabel: false, searchStringActive: false, minRating: 0, columnBrowserActive: false, filtersActive: false, labelOp: "any", searchTarget: "all", searchString: "", searchOp: "all", gpsLocation: false };
let filter: Record<string, unknown>;
let selectedCount: number;
type Mark = { stars: number; label?: string; flag?: string; name: string };
let marks: Record<string, Mark>;
const COLORS = ["red", "yellow", "green", "blue", "purple"];

function passes(m: Mark): boolean {
  const labels = COLORS.filter((_, i) => filter[`label${i + 1}`] === true);
  const min = Number(filter["minRating"]);
  const stars = filter["ratingOp"] === "==" ? m.stars === min : filter["ratingOp"] === "<=" ? m.stars <= min : m.stars >= min;
  const labelled = (labels.length === 0 && filter["noLabel"] !== true) || (m.label !== undefined ? labels.includes(m.label) : filter["noLabel"] === true);
  const flagged = filter["pick"] === "<nil>" || filter["pick"] === ({ pick: "flagged", reject: "rejected" }[m.flag ?? ""] ?? "unflagged");
  if (filter["filtersActive"] === true && !(stars && labelled && flagged)) return false;
  return filter["searchStringActive"] !== true || m.name.includes(String(filter["searchString"]));
}

beforeEach(async () => {
  client.stop();
  lr.lrcVersion = "16.1";
  client.start();
  await client.waitConnected(2000);
  [filter, selectedCount] = [{ ...NONE }, 1];
  marks = { "SIM-UUID": { stars: 0, name: "AVGfilter-1.JPG" }, "SIM-LIB-2": { stars: 0, name: "AVGfilter-2.JPG" }, "SIM-LIB-3": { stars: 0, name: "AVGfilter-3.JPG" } };
  plugin.handlers.set("get_catalog_info", () => ok({ path: "D:\\Checks.lrcat", platform: "windows", features: [] }));
  plugin.handlers.set("get_active_sources", () => ok({ selected_count: selectedCount, sources: [{ kind: "folder", name: "F", path: "D:\\F" }], filter }));
  plugin.handlers.set("set_view_filter", (p) => {
    const before = filter;
    filter = { ...filter, ...(p["filter"] as object | undefined) };
    return ok({ before, after: filter });
  });
  // lr_show_photos (issue #358) opens All Photographs for the check, in a build that has it.
  const screen = { module: "library", sources: [{ kind: "all_photographs" }], uuids: [], selected_count: 0 };
  plugin.handlers.set("show_photos", () => ok({ before: screen, after: screen }));
  plugin.handlers.set("get_filmstrip", (p) => {
    if (selectedCount > 1) return ok({ selected_count: selectedCount });
    const all = Object.entries(marks).filter(([, m]) => passes(m));
    const at = Number(p["offset"]);
    return ok({ selected_count: selectedCount, count: all.length, photos: all.slice(at, at + Number(p["limit"])).map(([uuid, m]) => ({ uuid, local_id: 1, filename: m.name, rating: m.stars })) });
  });
});

const set = async (args: SetFilterArgs) => (await tools.call(setLibraryFilter, args)).json;
const fails = (p: Promise<unknown>): Promise<ToolError> => p.then(() => { throw new Error("expected a failure"); }, toToolError);

describe("library_filter", () => {
  it("says a filter is on, in words and as data, wherever what is open is named", async () => {
    expect((await tools.call(getCatalogInfo, {})).json).toMatchObject({ library_filter: { on: false } });
    filter = { ...NONE, filtersActive: true, minRating: 4, label1: true, label5: true };
    const want = { library_filter: { on: true, shows_only: ["4 stars or more", "color label red or purple"], data: { minRating: 4, label1: true, searchString: "" } }, library_filter_note: expect.stringContaining("only the photos that pass") };
    expect((await tools.call(getCatalogInfo, {})).json).toMatchObject(want);
    expect((await tools.getActivePhotoContext()).json).toMatchObject(want);
    expect((await tools.getSelectedPhotos({})).json).toMatchObject(want);
  });

  it("names every condition, a field it does not know included, and none for a filter that hides nothing", () => {
    expect(filterWords({ ...NONE, filtersActive: true })).toEqual([]);
    expect(filterWords({ ...NONE, minRating: 5, searchString: "heron" })).toEqual([]);
    expect(filterWords({ ...NONE, filtersActive: true, ratingOp: "==", pick: 1, searchStringActive: true, searchString: "heron", columnBrowserActive: true })).toEqual(['text "heron"', "0 stars exactly", "flag 1", expect.stringContaining("Metadata columns")]);
  });

  it("says when it could not be read, and nothing for an older plugin", async () => {
    plugin.handlers.set("get_active_sources", () => ok({ selected_count: 1, sources: [], filter_error: "closed" }));
    expect((await tools.call(getCatalogInfo, {})).json).toMatchObject({ library_filter: null, library_filter_note: expect.stringContaining("closed") });
    plugin.handlers.set("get_active_sources", () => ok({ selected_count: 1, sources: [] }));
    expect((await tools.call(getCatalogInfo, {})).json).not.toHaveProperty("library_filter");
  });
});

describe("lr_set_library_filter", () => {
  it("replaces the filter, and its undo puts the earlier one back", async () => {
    filter = { ...NONE, filtersActive: true, label2: true };
    const j = await set({ stars: 3, stars_match: "exactly", text: "heron" });
    expect(j).toMatchObject({ library_filter: { on: true, shows_only: ['text "heron"', "3 stars exactly"] }, before: { on: true, shows_only: ["color label yellow"] } });
    const undo = JSON.parse(/with (\{.*\}), with/.exec(String(j["undo"]))?.[1] ?? "") as SetFilterArgs;
    expect(await set(undo)).toMatchObject({ library_filter: { shows_only: ["color label yellow"] } });
    expect(filter).toEqual({ ...NONE, filtersActive: true, label2: true });
    expect(await set({ clear: true })).toMatchObject({ library_filter: { on: false } });
    expect(filter).toMatchObject({ label2: true, filtersActive: false });
  });

  it("takes the earlier filter's flag out, keeps it for the bar alone, and names one that stays", async () => {
    filter = { ...NONE, filtersActive: true, pick: 1 };
    await set({ show_filter_bar: true });
    expect(filter["pick"]).toBe(1);
    const j = await set({ stars: 3 });
    expect(j).toMatchObject({ library_filter: { shows_only: ["3 stars or more"] }, before: { shows_only: ["flag 1"] } });
    expect(j).not.toHaveProperty("still_on");
    plugin.handlers.set("set_view_filter", (p) => ok({ before: filter, after: { ...NONE, ...(p["filter"] as object), pick: 1 } }));
    expect(await set({ stars: 4 })).toMatchObject({ still_on: ["pick"], still_on_note: expect.stringContaining("filter bar") });
  });

  it("filters by flag, alone or with stars, and a later filter takes the flag out", async () => {
    const j = await set({ flag: "pick" });
    expect(j).toMatchObject({ library_filter: { on: true, shows_only: ["flag pick"], data: { pick: "flagged" } } });
    expect(j).not.toHaveProperty("still_on");
    expect(await set({ flag: "reject", stars: 2 })).toMatchObject({ library_filter: { shows_only: ["2 stars or more", "flag reject"] }, before: { shows_only: ["flag pick"] } });
    expect(await set({ stars: 2 })).toMatchObject({ library_filter: { shows_only: ["2 stars or more"] } });
    plugin.handlers.set("set_view_filter", () => ok({ before: filter, after: { ...NONE, filtersActive: true } }));
    expect((await fails(set({ flag: "none" }))).message).toContain("did not take pick");
  });

  it("keeps a text that reads as Lightroom's word for no value", async () => {
    const j = await set({ text: "<nil>" });
    expect(j).toMatchObject({ library_filter: { shows_only: ['text "<nil>"'], data: { searchString: "<nil>" } } });
    expect((j["library_filter"] as { data: object }).data).not.toHaveProperty("pick");
    expect((await set({ text: "heron" }))["undo"]).toContain('"searchString":"<nil>"');
  });

  it("fails, with the way back, when Lightroom does not take a field or raises", async () => {
    plugin.handlers.set("set_view_filter", () => ok({ before: NONE, after: { ...NONE, filtersActive: true } }));
    const e = await fails(set({ stars: 4 }));
    expect(e).toMatchObject({ code: "FILTER_NOT_SET", message: expect.stringMatching(/did not take minRating.*"restore"/) });
    plugin.handlers.set("set_view_filter", () => ok({ before: NONE, after: NONE, write_error: "no" }));
    expect((await fails(set({ clear: true }))).message).toMatch(/did not set the filter: no/);
  });

  it("says how many photos are on show, and when Lightroom has not changed them", async () => {
    const answer = (more: object) => plugin.handlers.set("set_view_filter", (p) => ok({ before: NONE, after: { ...NONE, ...(p["filter"] as object) }, ...more }));
    answer({ list: "changed", on_show: 2 });
    const j = await set({ stars: 4 });
    expect(j).toMatchObject({ on_show: 2 });
    expect(j).not.toHaveProperty("on_show_note");
    answer({ list: "unchanged", on_show: 5 });
    expect((await set({ stars: 4 }))["on_show_note"]).toMatch(/did not change/);
    answer({ list: "moving", on_show: 5 });
    expect((await set({ stars: 4 }))["on_show_note"]).toMatch(/still changing/);
  });

  it("is refused while a session is open, with nothing sent", async () => {
    await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    expect((await fails(set({ clear: true }))).code).toBe("SESSION_ALREADY_ACTIVE");
    expect(sent("set_view_filter")).toEqual([]);
  });

  it("takes conditions, clear or restore, one of them", () => {
    const valid = (a: unknown): boolean => PHOTO_DEFS.find((d) => d.name === "lr_set_library_filter")!.schema.safeParse(a).success;
    for (const a of [{ stars: 0 }, { labels: ["none"] }, { clear: true }, { restore: {} }, { show_filter_bar: false }, { text: "x", show_filter_bar: true }]) expect(valid(a), JSON.stringify(a)).toBe(true);
    for (const a of [{}, { clear: false }, { clear: true, stars: 1 }, { restore: {}, text: "x" }, { stars_match: "exactly" }, { stars_match: "exactly", text: "x" }]) expect(valid(a), JSON.stringify(a)).toBe(false);
  });
});

describe("lr_get_selected_photos scope filmstrip", () => {
  it("pages the photos on show and says a filter is on; the default stays the selection", async () => {
    marks["SIM-LIB-2"]!.stars = 5;
    expect((await tools.getSelectedPhotos({ scope: "filmstrip", limit: 2 })).json).toMatchObject({ scope: "filmstrip", count: 3, returned: 2, has_more: true, library_filter: { on: false } });
    await set({ stars: 4 });
    expect((await tools.getSelectedPhotos({ scope: "filmstrip" })).json).toMatchObject({ count: 1, has_more: false, photos: [{ uuid: "SIM-LIB-2" }], library_filter: { on: true } });
    expect(sent("get_selection")).toEqual([]);
    expect((await tools.getSelectedPhotos({})).json).not.toHaveProperty("scope");
  });

  it("says when the list did not come to rest", async () => {
    plugin.handlers.set("get_filmstrip", () => ok({ selected_count: 1, count: 0, photos: [], unsettled: true }));
    expect((await tools.getSelectedPhotos({ scope: "filmstrip" })).json["filmstrip_note"]).toMatch(/may be wrong/);
  });

  it("says it cannot be read with several photos selected", async () => {
    selectedCount = 3;
    expect(await fails(tools.getSelectedPhotos({ scope: "filmstrip" }))).toMatchObject({ code: "FILMSTRIP_NOT_READABLE", details: { selected_count: 3 }, message: expect.stringContaining("selection was left alone") });
  });
});

describe("npm run filter:check", () => {
  async function check(): Promise<string[]> {
    const steps: Step[] = [];
    plugin.handlers.set("set_rating", (p) => {
      const m = marks[String(p["photo_uuid"])]!;
      const before = m.stars;
      m.stars = Number(p["rating"]);
      return ok({ uuid: p["photo_uuid"], local_id: 1, before, after: m.stars, changed: true });
    });
    plugin.handlers.set("set_color_label", (p) => {
      marks[String(p["photo_uuid"])]!.label = String(p["label"]);
      return ok({ uuid: p["photo_uuid"], local_id: 1, before: "none", after: p["label"], changed: true });
    });
    plugin.handlers.set("set_flag", (p) => {
      marks[String(p["photo_uuid"])]!.flag = p["flag"] === 1 ? "pick" : p["flag"] === -1 ? "reject" : "none";
      return ok({ uuid: p["photo_uuid"], local_id: 1, before: 0, after: p["flag"], changed: true });
    });
    const c = { tools, client, say: () => undefined, steps, photos: ["SIM-UUID", "SIM-LIB-2", "SIM-LIB-3"], prefix: "AVGfilter", outDir: tmp };
    try {
      await FILTER_CHECK.steps(c);
    } finally {
      expect(await FILTER_CHECK.cleanup?.(c)).toBeNull();
    }
    return steps.filter((s) => !s.ok).map((s) => `${s.step}: ${(s.detail as { wrong: string[] }).wrong.join("; ")}`);
  }

  it("passes on a Lightroom that does as asked, and leaves the filter as it was", async () => {
    filter = { ...NONE, filtersActive: true, minRating: 1 };
    expect(await check()).toEqual([]);
    expect(filter).toEqual({ ...NONE, filtersActive: true, minRating: 1 });
  });

  it("changes nothing when the filter cannot be read or the photos cannot be brought on show", async () => {
    const [read, select] = [plugin.handlers.get("get_active_sources")!, plugin.handlers.get("select_photo")!];
    plugin.handlers.set("get_active_sources", () => ok({ selected_count: 1, sources: [], filter_error: "closed" }));
    await expect(check()).rejects.toThrow(/could not be read \(closed\)/);
    expect(sent("set_view_filter")).toEqual([]);
    plugin.handlers.set("get_active_sources", read);
    plugin.handlers.set("select_photo", () => ({ ok: false, error: { code: "select_failed", message: "not on show", recoverable: true } }));
    filter = { ...NONE, filtersActive: true, minRating: 2 };
    await expect(check()).rejects.toThrow(/All Photographs/);
    expect(filter).toEqual({ ...NONE, filtersActive: true, minRating: 2 });
    plugin.handlers.set("select_photo", select);
  });

  it("fails when a color is another one than the filter's field says", async () => {
    setLaterMs(1);
    COLORS.reverse();
    const wrong = await check();
    COLORS.reverse();
    expect(wrong.join("\n")).toMatch(/label/);
  });
});
