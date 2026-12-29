// GitHub issue #309: lr_rotate_photos, lr_smart_previews, lr_get_catalog_info, lr_search_photos' file_names and
// lr_get_metadata's last_edit_time, catalog and expect_catalog, through the Tools class against the simulated
// Lightroom; the plugin's new commands are stand-ins set here (what Lightroom does is [unverified] until Jim's check;
// the Lua side is plugin\spec\Rotate_spec.lua, SmartPreviews_spec.lua and PhotoLookup_spec.lua).

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/index.js";
import { TURNS, matchNames, readEvery } from "../src/library/index.js";
import { CATALOG_DEFS } from "../src/mcp/defs-catalog.js";
import { toToolError, type ToolError } from "../src/mcp/index.js";
import { LRC_FEATURES, featureReport } from "../src/mcp/lightroom-support.js";
import type { ToolContext, ToolOutput } from "../src/mcp/tools-shared.js";
import { getCatalogInfo, rotatePhotos, smartPreviews } from "../src/mcp/tools-photos.js";
import { avgPlugin } from "./helpers/lua-code.js";
import { client, lr, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
afterEach(() => vi.restoreAllMocks());

const ok = (payload: unknown) => ({ ok: true as const, payload });
const refuse = (code: string, message: string) => ({ ok: false as const, error: { code, message, recoverable: false } });
const fails = async (p: Promise<ToolOutput>): Promise<ToolError> => {
  try {
    await p;
  } catch (err) {
    return toToolError(err);
  }
  throw new Error("expected the call to fail");
};
/** The command named gets no answer. */
function unanswered(name: string): void {
  const request = client.request.bind(client);
  vi.spyOn(client, "request").mockImplementation(((n: never, ...rest: never[]) =>
    n === name ? Promise.reject(new BridgeError("timeout", `${name} timed out`, true)) : (request as (...a: never[]) => Promise<unknown>)(n, ...rest)) as never);
}

describe("lr_rotate_photos", () => {
  it("knows every turn, and a turn left undoes a turn right", () => {
    expect(TURNS.right).toEqual({ AB: "BC", BC: "CD", CD: "DA", DA: "AB", BA: "AD", AD: "DC", DC: "CB", CB: "BA" });
    for (const [before, after] of Object.entries(TURNS.right)) expect(TURNS.left[after]).toBe(before);
  });

  it("sends one turn per photo with the expected codes, and answers from the read-back", async () => {
    const reads: Record<string, unknown> = { A: { before: "AB", after: "BC" }, B: { before: "BC", after: "BC" }, C: { before: "AB", after: "BC", write_error: "boom" } };
    plugin.handlers.set("rotate_photo", (p) =>
      p["photo_uuid"] === "V" ? refuse("unsupported_video", "clip.mov is a video") : ok({ uuid: p["photo_uuid"], ...(reads[String(p["photo_uuid"])] as object) }),
    );
    const out = await tools.call(rotatePhotos, { uuids: ["A", "B", "V", "C"], direction: "right" });
    expect(sent("rotate_photo")).toHaveLength(4);
    expect(sent("rotate_photo")[0]).toEqual({ photo_uuid: "A", direction: "right", turns: TURNS.right });
    expect(out.json).toMatchObject({
      changed: 1,
      photos: [{ uuid: "A", before: "AB", after: "BC", changed: true }],
      failed: [{ uuid: "B", code: "ROTATION_NOT_TAKEN", before: "BC" }, { uuid: "V", code: "UNSUPPORTED_VIDEO" }, { uuid: "C", code: "WRITE_FAILED", after: "BC" }],
      undo: expect.stringContaining('direction "left"'),
    });
  });

  it("starts no more turns when the time is up, counted from the call, and says which photos were not turned", async () => {
    plugin.handlers.set("rotate_photo", (p) => ok({ uuid: p["photo_uuid"], before: "AB", after: "BC" }));
    let t = 0;
    const slow = (ctx: ToolContext, args: Parameters<typeof rotatePhotos>[1]) => rotatePhotos(ctx, args, { now: () => (t += 20), ms: 30 });
    const out = await tools.call(slow, { uuids: ["A", "B", "C"], direction: "right" });
    expect(sent("rotate_photo").map((p) => p["photo_uuid"])).toEqual(["A", "B"]);
    expect(out.json).toMatchObject({ changed: 2, photos: [{ uuid: "A" }, { uuid: "B" }], not_yet: ["C"], next: expect.stringContaining("uuids = not_yet only") });
  });

  it("stops at an unanswered turn, sends it once, and says the photo may be turned already", async () => {
    unanswered("rotate_photo");
    const e = await fails(tools.call(rotatePhotos, { uuids: ["A", "B"], direction: "left" }));
    expect(e).toMatchObject({ code: "BRIDGE_TIMEOUT", recoverable: false, details: { maybe_written: "A", not_sent: ["B"] } });
    expect(e.message).toMatch(/A may already be turned: look at it .* before turning it again/);
    expect(vi.mocked(client.request).mock.calls.filter(([n]) => (n as string) === "rotate_photo")).toHaveLength(1);
  });
});

describe("lr_smart_previews", () => {
  it("status reads with no confirm and changes nothing", async () => {
    plugin.handlers.set("smart_preview", (p) => ok({ uuid: p["photo_uuid"], copy_name: "Copy 1", path: "D:\\a\\one.tif", before: "present", original: "offline" }));
    const out = await tools.call(smartPreviews, { uuids: ["A"], action: "status" });
    expect(sent("smart_preview")).toEqual([{ photo_uuid: "A", action: "status" }]);
    expect(out.json).toEqual({ action: "status", photos: [{ uuid: "A", filename: null, copy_name: "Copy 1", path: "D:\\a\\one.tif", smart_preview: "present", original: "offline" }], failed: [] });
  });

  it("remove needs confirm: true, and is sent with it", async () => {
    plugin.handlers.set("smart_preview", (p) =>
      ok(p["photo_uuid"] === "A" ? { uuid: "A", before: "present", after: "absent", original: "online", result: "deleted" } : { uuid: "B", before: "present", original: "offline", refused: "original_offline" }),
    );
    expect((await fails(tools.call(smartPreviews, { uuids: ["A"], action: "remove" }))).code).toBe("CONFIRM_REQUIRED");
    expect(sent("smart_preview")).toEqual([]);
    const out = await tools.call(smartPreviews, { uuids: ["A", "B"], action: "remove", confirm: true });
    expect(sent("smart_preview")[0]).toEqual({ photo_uuid: "A", action: "remove", confirm: true });
    expect(out.json).toMatchObject({ photos: [{ uuid: "A", after: "absent", changed: true }], failed: [{ uuid: "B", code: "ORIGINAL_OFFLINE", before: "present", after: "present" }] });
  });

  it("build believes the read-back, not Lightroom's answer", async () => {
    const answers: Record<string, unknown> = {
      A: { before: "absent", after: "absent", result: "created" },
      B: { before: "absent", after: "present", result: "failed" },
      C: { before: "present", after: "present" },
    };
    plugin.handlers.set("smart_preview", (p) => ok({ uuid: p["photo_uuid"], original: "online", ...(answers[String(p["photo_uuid"])] as object) }));
    const out = await tools.call(smartPreviews, { uuids: ["A", "B", "C"], action: "build" });
    expect(out.json).toMatchObject({
      photos: [{ uuid: "B", changed: true }, { uuid: "C", changed: false }],
      failed: [{ uuid: "A", code: "NOT_BUILT", message: expect.stringContaining('answered "created", and the Smart Preview reads back absent') }],
    });
  });

  it("stops starting photos when the time is up, and says which are left", async () => {
    plugin.handlers.set("smart_preview", (p) => ok({ uuid: p["photo_uuid"], before: "absent", after: "present", original: "online" }));
    let t = 0;
    const slow = (ctx: ToolContext, args: Parameters<typeof smartPreviews>[1]) => smartPreviews(ctx, args, { now: () => (t += 20), ms: 10 });
    const out = await tools.call(slow, { uuids: ["A", "B", "C"], action: "build" });
    expect(out.json).toMatchObject({ photos: [{ uuid: "A" }], not_yet: ["B", "C"], next: expect.stringContaining("not_yet") });
  });

  it("an unanswered build names the photo Lightroom may still work on", async () => {
    unanswered("smart_preview");
    expect(await fails(tools.call(smartPreviews, { uuids: ["A", "B"], action: "build" }))).toMatchObject({ code: "BRIDGE_TIMEOUT", details: { maybe_done: "A", not_started: ["B"] } });
  });
});

describe("lr_get_catalog_info", () => {
  // Issue #394: `features` is the engine's own list; a call the plugin looked for and did not find is told as missing.
  it.each([[undefined], [[{ feature: "AI Denoise", tools: "lr_apply_denoise", available: false, reason: "the plugin's" }]]])("answers with no photo selected and a newer Lightroom's notice (the plugin's features: %j)", async (features) => {
    lr.selected = "";
    vi.spyOn(client, "hello").mockReturnValue({ ...(client.hello() as NonNullable<ReturnType<typeof client.hello>>), lrc_version: "17.0" });
    plugin.handlers.set("get_catalog_info", () => ok({ path: "D:\\Cat\\Main.v13.lrcat", platform: "windows", ...(features ? { features } : {}) }));
    const out = await tools.call(getCatalogInfo, {});
    expect(out.json).toMatchObject({
      catalog: { path: "D:\\Cat\\Main.v13.lrcat", name: "Main.v13" },
      platform: "windows",
      lightroom_version: "17.0",
      engine_version: "test",
      notices: [expect.stringContaining("17.0 is newer than")],
    });
    expect(out.json["features"]).toEqual(featureReport("17.0").map((f) => (features && f.feature === "AI Denoise" ? { ...f, available: false, reason: "the plugin's" } : f)));
  });

  it("asks Needs.lua exactly what the features' own commands ask it", () => {
    const lua = (f: string) => readFileSync(path.join(avgPlugin, f), "utf8");
    const own = [...lua("CatalogInfo.lua").matchAll(/Needs\.(?:check|release)\(.*?\)(?=\))/g)].map(([call]) => call);
    expect(own).toHaveLength(12);
    const commands = ["Metadata.lua", "MaskControl.lua", "MaskClean.lua", "Remove.lua", "Denoise.lua", "Enhance.lua", "LensBlur.lua", "PointColors.lua", "Reflection.lua", "Spots.lua", "People.lua"].map(lua).join("\n");
    for (const call of own.filter((c) => !c.includes("AI mask"))) expect(commands).toContain(call);
    expect(lua("Masks.lua")).toContain('Needs.check("Computing an AI mask", "13.3"');
    expect(own).toContain('Needs.release("Computing an AI mask", 13, 3)');
    // Issue #394: each row is one of the engine's table. Its calls are too: the commands' are (sdk-version-gate.test.ts).
    const rows = LRC_FEATURES.flatMap((x) => [`("${x.name}", "${x.since}", `, `("${x.name}", ${x.since.replace(".", ", ")})`]);
    for (const call of own) expect(rows.filter((row) => call.includes(row)), call).toHaveLength(1);
  });
});

describe("lr_search_photos file_names", () => {
  const schema = CATALOG_DEFS.find((d) => d.name === "lr_search_photos")?.schema;

  it("searches once for any of the names and matches them exactly, case aside", async () => {
    lr.library.photos.push({ uuid: "TWIN", local_id: 9, filename: "20260907-_OZ80099.NEF", rating: 0, keywords: [], day: "2026-09-07", gps: null, folder: "D:\\Other" });
    lr.library.photos.push({ uuid: "LONGER", local_id: 10, filename: "x20260908-_OZ80100.NEF", rating: 0, keywords: [], day: "2026-09-07", gps: null });
    const out = await tools.searchPhotos({ file_names: ["20260908-_OZ80100.NEF", "20260907-_OZ80099.NEF", "gone.NEF"] });
    expect(sent("search_photos")).toHaveLength(1);
    expect(sent("search_photos")[0]).toMatchObject({ criteria: [{ combine: "union", entries: [{ criteria: "filename", operation: "all", value: "20260908-_OZ80100.NEF" }, {}, {}] }], offset: 0, limit: 500 });
    expect(out.json["by_name"]).toEqual({ resolved: { "20260908-_OZ80100.NEF": "SIM-LIB-3" }, ambiguous: { "20260907-_OZ80099.NEF": ["SIM-LIB-2", "TWIN"] }, missing: ["gone.NEF"] });
    expect(out.json).toMatchObject({ count: 3, has_more: false });
    const inFolder = await tools.searchPhotos({ file_names: ["20260907-_OZ80099.NEF"], folder: "D:\\Other", rating: 0 });
    expect(inFolder.json["by_name"]).toMatchObject({ resolved: { "20260907-_OZ80099.NEF": "TWIN" }, ambiguous: {} });
  });

  it("leaves virtual copies out of by_name unless asked", () => {
    const photos = [{ uuid: "M", filename: "a.NEF" }, { uuid: "C", filename: "A.nef", is_virtual_copy: true }, { uuid: "D", filename: "b.NEF", is_virtual_copy: true }];
    expect(matchNames(["a.nef", "B.NEF"], photos, false).by_name).toEqual({ resolved: { "a.nef": "M" }, ambiguous: {}, missing: [], only_virtual_copies: ["B.NEF"] });
    expect(matchNames(["a.nef", "B.NEF"], photos, true).by_name).toEqual({ resolved: { "B.NEF": "D" }, ambiguous: { "a.nef": ["M", "C"] }, missing: [] });
  });

  it("reads every page, and refuses rather than call a name missing when it could not", async () => {
    const all = Array.from({ length: 1100 }, (_, i) => ({ uuid: `U${i}`, filename: `f${i}.NEF` }));
    const offsets: number[] = [];
    const page = async (offset: number, limit: number) => (offsets.push(offset), { count: all.length, photos: all.slice(offset, offset + limit) });
    expect(await readEvery(page)).toHaveLength(1100);
    expect(offsets).toEqual([0, 500, 1000]);
    await expect(readEvery(async (o, l) => ({ count: o === 0 ? 1100 : 1099, photos: all.slice(o, o + l) }))).rejects.toMatchObject({ code: "SEARCH_INCOMPLETE" });
    await expect(readEvery(async () => ({ count: 10_001, photos: [] }))).rejects.toMatchObject({ code: "TOO_MANY_MATCHES" });
    await expect(readEvery(async () => ({ count: 2, photos: [{ uuid: "A", filename: "a.NEF" }, { uuid: "B" }] }))).rejects.toMatchObject({ code: "SEARCH_INCOMPLETE" });
    expect(await readEvery(async () => ({ count: 0, photos: [] }))).toEqual([]);
  });

  it("names an older plugin, and refuses filename, offset and names that differ in case only", async () => {
    plugin.handlers.set("search_photos", () => refuse("bad_request", "criteria must be a list of { criteria, operation, value }"));
    expect((await fails(tools.searchPhotos({ file_names: ["a.NEF"] }))).code).toBe("PLUGIN_TOO_OLD");
    const takes = (a: unknown) => schema?.safeParse(a).success;
    expect(takes({ file_names: ["a.NEF"], rating: 3, limit: 5, include_virtual_copies: true })).toBe(true);
    for (const bad of [{ file_names: ["a.NEF"], filename: "a" }, { file_names: ["a.NEF"], offset: 0 }, { file_names: ["a.NEF", "A.nef"] }, { file_names: [] }, { include_virtual_copies: true }]) expect(takes(bad)).toBe(false);
  });
});

describe("lr_get_metadata: last_edit_time, catalog, expect_catalog", () => {
  const MAIN = "D:\\Cat\\Main.lrcat";

  it("gives the last edit in UTC and the open catalog", async () => {
    plugin.handlers.set("get_metadata", (p) => ok({ uuid: p["photo_uuid"], catalog_path: MAIN, ...(p["photo_uuid"] === "A" ? { last_edit: 0.5 } : p["photo_uuid"] === "C" ? { last_edit: 0 } : {}) }));
    const out = await tools.getMetadata({ uuids: ["A", "B", "C"], expect_catalog: "d:\\cat\\main.lrcat" });
    expect(sent("get_metadata")[0]).toEqual({ photo_uuid: "A", expect_catalog: "d:\\cat\\main.lrcat" });
    expect(out.json).toMatchObject({ catalog: { path: MAIN, name: "Main" }, photos: [{ last_edit_time: "2001-01-01T00:00:00.500Z" }, { last_edit_time: null }, { last_edit_time: null }] });
    expect((out.json["photos"] as object[])[0]).not.toHaveProperty("catalog_path");
  });

  it("stops at the first photo when the plugin refuses another catalog", async () => {
    plugin.handlers.set("get_metadata", () => refuse("wrong_catalog", "the catalog open in Lightroom is X"));
    expect((await fails(tools.getMetadata({ uuids: ["A", "B"], expect_catalog: MAIN }))).code).toBe("WRONG_CATALOG");
    expect(sent("get_metadata")).toHaveLength(1);
  });

  it("works with an older plugin: no last_edit_time, the catalog from hello, expect_catalog checked against it", async () => {
    const plain = await tools.getMetadata({ uuids: ["SIM-LIB-2"] });
    expect(plain.json).toMatchObject({ catalog: null, photos: [{ uuid: "SIM-LIB-2" }] });
    expect((plain.json["photos"] as object[])[0]).not.toHaveProperty("last_edit_time");
    vi.spyOn(client, "hello").mockReturnValue({ ...(client.hello() as NonNullable<ReturnType<typeof client.hello>>), catalog_path: MAIN });
    expect((await tools.getMetadata({ uuids: ["SIM-LIB-2"], expect_catalog: MAIN })).json).toMatchObject({ catalog: { path: MAIN } });
    expect((await fails(tools.getMetadata({ uuids: ["SIM-LIB-2"], expect_catalog: "D:\\Other.lrcat" }))).code).toBe("WRONG_CATALOG");
  });
});
