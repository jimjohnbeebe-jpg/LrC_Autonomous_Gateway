// GitHub issues #326 and #324: active_sources, selected_count and active_photo_note, against the simulated Lightroom;
// the plugin's side is plugin\spec\Sources_spec.lua.

import { describe, expect, it } from "vitest";
import { saysWhichOrThatItCannot } from "../src/devtools/source-probe.js";
import { collectionPhotos } from "../src/mcp/collection-find.js";
import { getCatalogInfo } from "../src/mcp/tools-photos.js";
import { addCopy, client, lr, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const ok = (payload: unknown) => ({ ok: true as const, payload });
const opened = (sources: unknown[], selected_count = 1): void => void plugin.handlers.set("get_active_sources", () => ok({ sources, selected_count }));
const trip = { kind: "collection", id: 7, name: "Trip", set_path: "2026 / May", smart: false };
const info = (): void => void plugin.handlers.set("get_catalog_info", () => ok({ path: "D:\\Cat\\Main.lrcat", platform: "windows", features: [] }));

describe("active_sources", () => {
  it("names the open collection with no photo selected, and the next one after a change", async () => {
    info();
    lr.selected = "";
    opened([trip], 0);
    const first = (await tools.call(getCatalogInfo, {})).json;
    expect(first).toMatchObject({ active_sources: [{ kind: "collection", id: 7, name: "Trip", set: "2026 / May" }], selected_count: 0 });
    expect(first["active_sources_note"]).toBeUndefined();
    opened([{ kind: "smart_collection", id: 8, name: "Best", smart: true }], 0);
    expect((await tools.call(getCatalogInfo, {})).json["active_sources"]).toEqual([{ kind: "smart_collection", id: 8, name: "Best", smart: true, set: null }]);
    expect(sent("get_active_sources")).toHaveLength(2);
  });

  it.each([[[trip, { ...trip, id: 9 }]], [[{ kind: "folder", name: "F", path: "D:\\F" }]], [[{ kind: "collection_set", id: 5, name: "2026" }]]])("says when it is not one collection: %j", async (sources) => {
    info();
    opened(sources);
    expect((await tools.call(getCatalogInfo, {})).json["active_sources_note"]).toMatch(/not one collection/);
  });

  it("says that what Lightroom does not name is unsupported, and takes a published collection for one", async () => {
    info();
    opened([]);
    expect((await tools.call(getCatalogInfo, {})).json).toMatchObject({ active_sources: [{ kind: "unsupported" }], active_sources_note: expect.stringMatching(/saved web.*lr_get_selected_photos/) });
    opened([{ kind: "published_collection", id: 5, name: "Site", smart: false }]);
    expect((await tools.call(getCatalogInfo, {})).json["active_sources_note"]).toBeUndefined();
  });

  it("is in the photo context and the selection too", async () => {
    opened([trip], 3);
    expect((await tools.getActivePhotoContext()).json).toMatchObject({ active_sources: [{ id: 7 }], selected_count: 3 });
    expect((await tools.getSelectedPhotos({})).json).toMatchObject({ active_sources: [{ id: 7 }], count: expect.any(Number) });
  });

  it("says that an older plugin does not know, and keeps the rest of the answer", async () => {
    plugin.handlers.set("get_active_sources", () => ({ ok: false, error: { code: "unknown_command", message: "x", recoverable: false } }));
    expect((await tools.getActivePhotoContext()).json).toMatchObject({ uuid: lr.selected, active_sources: null, active_sources_note: expect.stringContaining("update the plugin") });
    plugin.handlers.set("get_active_sources", () => ({ ok: false, error: { code: "busy", message: "waited 60 s", recoverable: true } }));
    expect((await tools.getActivePhotoContext()).json["active_sources_note"]).toMatch(/waited 60 s/);
  });
});

it("a collection not found by its name is not said to be missing from Lightroom", async () => {
  plugin.handlers.set("list_collections", () => ok({ collections: [] }));
  await expect(collectionPhotos(client, "Web Gallery", 5)).rejects.toMatchObject({ code: "UNKNOWN_COLLECTION", message: expect.stringMatching(/does not mean Lightroom has none.*web, print, slideshow and book/) });
});

it("source:probe --saved takes the open collection's name or a plain cannot, never none or another", () => {
  const says = (...sources: Parameters<typeof saysWhichOrThatItCannot>[0]) => saysWhichOrThatItCannot(sources, "Web");
  for (const s of [{ kind: "collection", name: "Web" }, { kind: "published_collection", name: "Web" }, { kind: "other", name: "LrWeb" }, { kind: "unreadable" }, { kind: "unsupported" }]) expect(says(s)).toBe(true);
  for (const s of [{ kind: "collection", name: "Plain" }, { kind: "collection_set", name: "Web" }, { kind: "folder", name: "Web" }]) expect(says(s)).toBe(false);
  expect(says()).toBe(false);
  expect(says({ kind: "other" }, { kind: "other" })).toBe(false);
});

describe("active_photo_note", () => {
  it("flags a photo no earlier call was about, once, and not the photo worked on", async () => {
    opened([trip]);
    const master = lr.selected;
    const copy = addCopy(1);
    expect((await tools.getActivePhotoContext()).json["active_photo_note"]).toBeUndefined(); // nothing earlier
    lr.selected = copy;
    expect((await tools.getSelectedPhotos({})).json["active_photo_note"]).toMatch(/ask the user/);
    expect((await tools.getActivePhotoContext()).json["active_photo_note"]).toBeUndefined(); // reported by now
    plugin.handlers.set("search_photos", () => ok({ count: 1, photos: [{ uuid: master, local_id: 1, filename: "a.NEF", rating: 0 }] }));
    await tools.searchPhotos({ filename: "a" }); // a search is about the photos it lists
    expect((await tools.getActivePhotoContext()).json["active_photo_note"]).toContain(master);
    await tools.setRating({ uuids: [master], rating: 3 });
    expect((await tools.getActivePhotoContext()).json["active_photo_note"]).toContain(master);
  });

  const selection = (...uuids: string[]) => {
    lr.selected = uuids[0] as string;
    plugin.handlers.set("get_selection", () => ok({ count: uuids.length, photos: uuids.map((uuid) => ({ uuid, local_id: 1, filename: "a.NEF" })) }));
  };

  it("says nothing when part of the selection was rated and the active photo is the same, and does when it moved", async () => {
    opened([trip]);
    const [a, b, c] = [lr.selected, addCopy(1), addCopy(2)] as [string, string, string];
    selection(a, b, c);
    await tools.getSelectedPhotos({});
    await tools.setRating({ uuids: [b, c], rating: 3 });
    expect((await tools.getSelectedPhotos({})).json["active_photo_note"]).toBeUndefined();
    await tools.setRating({ uuids: [b], rating: 3 });
    selection(c, a, b);
    expect((await tools.getSelectedPhotos({})).json["active_photo_note"]).toContain(b);
  });

  it("names each photo of the last call once", async () => {
    opened([trip]);
    const [a, b] = [lr.selected, addCopy(1)] as [string, string];
    await tools.getPreview({ uuid: a });
    selection(b);
    const note = String((await tools.getSelectedPhotos({})).json["active_photo_note"]);
    expect(note.split(a)).toHaveLength(2);
  });
});
