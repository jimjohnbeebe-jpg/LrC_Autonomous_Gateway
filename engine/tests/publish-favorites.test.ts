// GitHub issue #309 group 3: lr_get_publish_status (the Lua side is plugin\spec\Publish_spec.lua) and lr_search_photos'
// ignore_extension, against the simulated Lightroom.

import { describe, expect, it } from "vitest";
import { stripPhotoExtension } from "../src/library/index.js";
import { CATALOG_DEFS } from "../src/mcp/defs-catalog.js";
import { DELIVERY_DEFS } from "../src/mcp/defs-delivery.js";
import { getPublishStatus } from "../src/mcp/tools-delivery.js";
import { toToolError } from "../src/mcp/index.js";
import { lr, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const takes = (defs: typeof CATALOG_DEFS, name: string, args: unknown) => defs.find((d) => d.name === name)?.schema.safeParse(args).success;
const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);

describe("lr_get_publish_status", () => {
  it("passes the ids and the page on, and says whether more follow", async () => {
    plugin.handlers.set("get_publish_status", (p) => ({
      ok: true as const,
      payload: p["collection_id"]
        ? { count: 3, photos: [{ uuid: "A", filename: "a.NEF", status: "edited", publish_count: 2 }, { status: "unavailable" }] }
        : p["service_id"] ? { count: 1, collections: [{ collection_id: 21, path: "2026 / Album" }] } : { count: 0, services: [] },
    }));
    expect((await tools.call(getPublishStatus, {})).json).toEqual({ count: 0, offset: 0, returned: 0, has_more: false, services: [] });
    expect((await tools.call(getPublishStatus, { service_id: 7 })).json).toMatchObject({ returned: 1, has_more: false, collections: [{ collection_id: 21 }] });
    const photos = await tools.call(getPublishStatus, { service_id: 7, collection_id: 21, limit: 2 });
    expect(photos.json).toMatchObject({ count: 3, returned: 2, has_more: true, photos: [{ uuid: "A", status: "edited" }, { status: "unavailable" }] });
    expect(sent("get_publish_status")).toEqual([{ offset: 0, limit: 100 }, { service_id: 7, offset: 0, limit: 100 }, { service_id: 7, collection_id: 21, offset: 0, limit: 2 }]);
  });

  it("names an older plugin, an unknown service, and an answer that is not the contract's", async () => {
    const refuse = (code: string) => plugin.handlers.set("get_publish_status", () => ({ ok: false as const, error: { code, message: "no", recoverable: false } }));
    refuse("unknown_command");
    expect(await codeOf(tools.call(getPublishStatus, {}))).toBe("FEATURE_UNAVAILABLE");
    refuse("unknown_service");
    expect(await codeOf(tools.call(getPublishStatus, { service_id: 9 }))).toBe("UNKNOWN_SERVICE");
    plugin.handlers.set("get_publish_status", () => ({ ok: true as const, payload: { count: 1, photos: [{ status: "published" }] } }));
    expect(await codeOf(tools.call(getPublishStatus, { service_id: 7, collection_id: 21 }))).not.toBe("no error");
  });

  it("takes a collection only with its service, and at most 200", () => {
    const ok = (args: unknown) => takes(DELIVERY_DEFS, "lr_get_publish_status", args);
    expect(ok({ service_id: 1, collection_id: 2, limit: 200 })).toBe(true);
    for (const bad of [{ collection_id: 2 }, { limit: 201 }, { service_id: 0 }, { offset: -1 }]) expect(ok(bad)).toBe(false);
  });
});

describe("lr_search_photos ignore_extension", () => {
  const add = (uuid: string, filename: string, folder?: string) => lr.library.photos.push({ uuid, local_id: 50 + lr.library.photos.length, filename, rating: 0, keywords: [], day: "2026-09-07", gps: null, ...(folder ? { folder } : {}) });

  it("strips a photo extension only", () => {
    const names = ["IMG_1234.jpg", "IMG_1234.NEF", "Smith.Jones", "a.b.CR3", "IMG_1234.v2", "IMG_1234", ".jpg", "notes.txt"];
    expect(names.map(stripPhotoExtension)).toEqual(["IMG_1234", "IMG_1234", "Smith.Jones", "a.b", "IMG_1234.v2", "IMG_1234", ".jpg", "notes.txt"]);
  });

  it("finds the raw a client's JPEG name stands for; two photos of one name stay ambiguous, and a folder narrows", async () => {
    add("RAW", "IMG_1234.NEF");
    add("LONGER", "IMG_12345.NEF");
    add("DOTTED", "Smith.Jones.NEF");
    add("TWIN-A", "IMG_7.NEF");
    add("TWIN-B", "IMG_7.jpg", "D:\\Other");
    const file_names = ["IMG_1234.jpg", "Smith.Jones", "IMG_7.jpg", "IMG_9.jpg"];
    const out = await tools.searchPhotos({ file_names, ignore_extension: true });
    expect(sent("search_photos")[0]).toMatchObject({ criteria: [{ entries: [{ value: "IMG_1234" }, { value: "Smith.Jones" }, { value: "IMG_7" }, { value: "IMG_9" }] }] });
    expect(out.json).toMatchObject({ count: 4, by_name: { resolved: { "IMG_1234.jpg": "RAW", "Smith.Jones": "DOTTED" }, ambiguous: { "IMG_7.jpg": ["TWIN-A", "TWIN-B"] }, missing: ["IMG_9.jpg"] } });
    const narrowed = await tools.searchPhotos({ file_names: ["IMG_7.jpg"], ignore_extension: true, folder: "D:\\Other" });
    expect(narrowed.json["by_name"]).toMatchObject({ resolved: { "IMG_7.jpg": "TWIN-B" } });
    const exact = await tools.searchPhotos({ file_names: ["IMG_1234.jpg", "IMG_7.jpg"] });
    expect(exact.json["by_name"]).toMatchObject({ resolved: { "IMG_7.jpg": "TWIN-B" }, missing: ["IMG_1234.jpg"] });
  });

  it("needs file_names", () => {
    expect(takes(CATALOG_DEFS, "lr_search_photos", { ignore_extension: true })).toBe(false);
    expect(takes(CATALOG_DEFS, "lr_search_photos", { file_names: ["a.jpg"], ignore_extension: true })).toBe(true);
  });
});
