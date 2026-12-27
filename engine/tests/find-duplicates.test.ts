// Issue #309 group 3: lr_find_duplicates (tools-duplicates.ts) against the Lightroom sim: groups, ranking, the reasons to
// look, what cannot be compared, and going on after the call budget.

import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { CULLING_DEFS } from "../src/mcp/defs-culling.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { KEEP_MS, findDuplicates, groupSamples, rankGroup, type FindDuplicatesArgs, type Sample } from "../src/mcp/tools-duplicates.js";
import { PreviewService } from "../src/preview/index.js";
import { client, intent, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

/** `scene`: another number is another picture; `blur`: less sharp. */
type Shot = { at: number | false; scene: number; blur?: number; width?: number; edit?: number; ev?: number; file?: string; exposure?: Record<string, number> };
let shots: Record<string, Shot>;
let tools: Tools;

beforeEach(() => {
  shots = {
    A: { at: 100, scene: 1, blur: 3 },
    B: { at: 101.5, scene: 1 },
    C: { at: 103, scene: 1, blur: 6 },
    D: { at: 104, scene: 2 }, // same time, another picture
    E: { at: 900, scene: 1 }, // same picture, much later
  };
  plugin.handlers.set("get_metadata", (p) => {
    const uuid = String(p["photo_uuid"]);
    const s = shots[uuid];
    if (!s) return { ok: false, error: { code: "unknown_photo", message: `no photo ${uuid}`, recoverable: false } };
    return { ok: true, payload: { uuid, filename: `${uuid}.NEF`, path: s.file ?? `D:\\${uuid}.NEF`, capture_time: "9/7/2026 10:13:52.770 AM", capture_seconds: s.at, exposure: s.exposure ?? false, last_edit: s.edit ?? 0, catalog_path: "D:\\Main.lrcat" } };
  });
  plugin.handlers.set("thumbnail_preview", async (p, id) => {
    const uuid = String(p["photo_uuid"]);
    const { scene, blur, width = 800, ev = 0 } = shots[uuid]!;
    const height = Math.round((width * 2) / 3);
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [u, v] = [(x / width) * 8, (y / height) * 8];
        data[y * width + x] = 128 + 50 * Math.sin(u * scene + v) + 40 * Math.cos(v * scene - u / 2) + (Math.floor(u * 12) % 2 ? 12 : -12);
      }
    }
    if (ev !== 0) for (let i = 0; i < data.length; i++) data[i] = Math.min(255, 255 * ((data[i]! / 255) ** 2.2 * 2 ** ev) ** (1 / 2.2)); // in linear light
    const dir = path.join(tmp, "previews", id);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "thumbnail.jpg");
    const img = sharp(data, { raw: { width, height, channels: 1 } });
    await (blur ? img.blur(blur) : img).toColourspace("srgb").jpeg({ quality: 92 }).toFile(file);
    return { ok: true, payload: { uuid, path: file, export_ms: 5 } };
  });
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
});

type Group = { suggested_keeper: string | null; needs_review: boolean; review_reasons: string[]; photos: Array<{ uuid: string; sharpness: number; sharpness_evened: number }> };
type Out = { complete: boolean; groups: Group[]; ungrouped: string[]; failed: Array<{ uuid: string; code: string; message: string }>; not_yet?: string[]; next?: string };
let clock = 0;
/** `tick`: how far each look at the clock moves it, against a budget of 30. */
const find = async (args: Partial<FindDuplicatesArgs> = {}, tick = 0): Promise<Out> =>
  (await tools.call((ctx, a: FindDuplicatesArgs) => findDuplicates(ctx, a, { now: () => (clock += tick), ms: 30 }), { uuids: ["A", "B", "C", "D", "E"], ...args })).json as unknown as Out;
const rendered = () => plugin.received.filter((r) => r.name === "thumbnail_preview").map((r) => r.payload["photo_uuid"]);

describe("lr_find_duplicates", () => {
  it("groups the burst, ranks it by sharpness and leaves the rest ungrouped", async () => {
    const r = await find();
    expect(r).toMatchObject({ complete: true, ungrouped: ["D", "E"], failed: [], counts: { compared: 5, groups: 1, failed: 0 }, time_window_seconds: 5, max_distance: 10 });
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]!.photos.map((p) => p.uuid)).toEqual(["B", "A", "C"]);
    expect(r.groups[0]).toMatchObject({ suggested_keeper: "B", needs_review: false, review_reasons: [] });
    expect(r.groups[0]!.photos[0]).toMatchObject({ filename: "B.NEF", capture_time: "9/7/2026 10:13:52.770 AM", width: 800, height: 533, stale_possible: true });
    expect(plugin.received.some((q) => /select|apply|set_/.test(q.name))).toBe(false);
  });

  it("takes both limits: a wider window joins E, a narrow one splits the burst", async () => {
    expect((await find({ time_window_seconds: 1000 })).groups[0]!.photos).toHaveLength(4);
    expect((await find({ time_window_seconds: 1 })).groups).toEqual([]);
  });

  it("suggests no keeper on a tie, and names a small gap and different preview sizes", async () => {
    shots = { A: { at: 1, scene: 1 }, B: { at: 1, scene: 1 } };
    expect((await find({ uuids: ["A", "B"] })).groups[0]).toMatchObject({ suggested_keeper: null, review_reasons: expect.arrayContaining(["tie"]) });
    shots["B"] = { at: 1, scene: 1, width: 700, edit: 1 };
    expect((await find({ uuids: ["A", "B"] })).groups[0]!.review_reasons).toContain("different_preview_sizes");
  });

  it("suggests no keeper between two copies of one file, and says why (issue #335)", async () => {
    shots = { A: { at: 1, scene: 1, ev: -2, file: "D:\\one.NEF" }, B: { at: 1, scene: 1, file: "D:\\one.NEF" } };
    expect((await find({ uuids: ["A", "B"] })).groups[0]).toMatchObject({ suggested_keeper: null, needs_review: true, review_reasons: ["same_capture"] });
  });

  it("lists a bracket apart from the burst, and says when the plugin is too old to find one (issue #336)", async () => {
    const at = (bias: number, shutter_speed: number) => ({ bias, shutter_speed, aperture: 8, iso: 64 });
    shots = { A: { at: 0, scene: 1, ev: -3, exposure: at(-3, 0.01) }, B: { at: 7, scene: 1, exposure: at(0, 0.08) }, C: { at: 60, scene: 1 }, D: { at: 61, scene: 1, blur: 3 } };
    const r = (await find({ uuids: ["A", "B", "C", "D"] })) as Out & { brackets: Array<{ frames: Array<{ uuid: string; ev: number }> }>; brackets_note?: string };
    expect(r.brackets.map((b) => b.frames.map((f) => [f.uuid, f.ev]))).toEqual([[["A", 0], ["B", 3]]]);
    expect(r).toMatchObject({ ungrouped: [], groups: [{ suggested_keeper: "C" }], counts: { groups: 1, brackets: 1 } });
    expect(r.brackets_note).toBeUndefined();
    const real = plugin.handlers.get("get_metadata")!;
    plugin.handlers.set("get_metadata", async (p, id) => {
      const a = (await real(p, id)) as { ok: true; payload: Record<string, unknown> };
      delete a.payload["exposure"];
      return a;
    });
    expect(await find({ uuids: ["C", "D"] })).toMatchObject({ brackets: [], brackets_note: expect.stringContaining("Update the plugin") });
  });

  it("evens out exposure: a darker sharp frame beats a brighter blurred one, and one frame at two exposures stays under the 10 % of small_sharpness_gap", async () => {
    shots = { A: { at: 1, scene: 1, ev: -2 }, B: { at: 1, scene: 1, blur: 1 }, C: { at: 1, scene: 1 } };
    const [g] = (await find({ uuids: ["A", "B", "C"] })).groups;
    const of = (u: string) => g!.photos.find((p) => p.uuid === u)!;
    expect(of("B").sharpness).toBeGreaterThan(of("A").sharpness); // the raw number alone would put the blurred one first
    expect(Math.abs(of("A").sharpness_evened / of("C").sharpness_evened - 1)).toBeLessThan(0.1);
    expect(g!.photos.at(-1)!.uuid).toBe("B");
  });

  it("lists a photo with no capture time, an unknown one and one whose preview failed, and still compares the others", async () => {
    shots["C"] = { at: false, scene: 1 };
    const real = plugin.handlers.get("thumbnail_preview")!;
    plugin.handlers.set("thumbnail_preview", (p, id) => (p["photo_uuid"] === "D" ? { ok: false, error: { code: "original_missing", message: "the file is offline", recoverable: true } } : real(p, id)));
    const r = await find({ uuids: ["A", "B", "C", "D", "X"] });
    expect(r.failed.map((f) => [f.uuid, f.code])).toEqual([["C", "NO_CAPTURE_TIME"], ["D", "ORIGINAL_MISSING"], ["X", "UNKNOWN_PHOTO"]]);
    expect(r.groups[0]!.photos.map((p) => p.uuid)).toEqual(["B", "A"]);
    expect(r).toHaveProperty("failed_note");
    plugin.handlers.set("thumbnail_preview", real);
    expect((await find({ uuids: ["A", "B", "D"] })).failed).toEqual([]); // tried again
  });

  it("stops at the budget with no keeper, and the same call again goes on without reading a photo twice", async () => {
    const first = await find({}, 20);
    expect(first.complete).toBe(false);
    expect(first.not_yet!.length).toBeGreaterThan(0);
    expect(first.next).toContain("ALL the same uuids");
    for (const g of first.groups) expect(g).toMatchObject({ suggested_keeper: null, review_reasons: expect.arrayContaining(["incomplete"]) });
    let r = first;
    for (let i = 0; i < 5 && !r.complete; i++) r = await find({}, 20);
    expect(r.complete).toBe(true);
    expect(r.groups[0]!.suggested_keeper).toBe("B");
    expect(rendered()).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("gets past a photo that keeps failing slowly", async () => {
    const real = plugin.handlers.get("thumbnail_preview")!;
    plugin.handlers.set("thumbnail_preview", (p, id) => (p["photo_uuid"] === "A" ? { ok: false, error: { code: "broken", message: "no", recoverable: true } } : real(p, id)));
    let r = await find({}, 100);
    for (let i = 0; i < 6 && !r.complete; i++) r = await find({}, 100);
    expect(r).toMatchObject({ complete: true, failed: [{ uuid: "A", code: "BROKEN" }] });
    expect(rendered().filter((u) => u === "A")).toHaveLength(1);
  });

  it("reads a photo again once it was edited, or after five minutes", async () => {
    await find({ uuids: ["A", "B"] });
    shots["B"]!.edit = 5;
    await find({ uuids: ["A", "B"] });
    expect(rendered()).toEqual(["A", "B", "B"]);
    clock += KEEP_MS + 1;
    await find({ uuids: ["A", "B"] });
    expect(rendered()).toHaveLength(5);
  });

  it("refuses with an older plugin, during a session, and stops when Lightroom no longer answers", async () => {
    const code = () => find().then(() => null, (e: unknown) => toToolError(e).code);
    const real = plugin.handlers.get("get_metadata")!;
    plugin.handlers.set("get_metadata", (p) => ({ ok: true, payload: { uuid: String(p["photo_uuid"]) } }));
    expect(await code()).toBe("FEATURE_UNAVAILABLE");
    plugin.handlers.set("get_metadata", (p) => ({ ok: true, payload: { uuid: String(p["photo_uuid"]), errors: ["dateTimeOriginal: busy"] } }));
    expect((await find({ uuids: ["A", "B"] })).failed.map((f) => f.code)).toEqual(["READ_FAILED", "READ_FAILED"]);
    plugin.handlers.set("get_metadata", () => ({ ok: false, error: { code: "bridge_timeout", message: "no answer", recoverable: true } }));
    expect(await code()).toBe("BRIDGE_TIMEOUT");
    plugin.handlers.set("get_metadata", real);
    const shot = plugin.handlers.get("thumbnail_preview")!;
    plugin.handlers.set("thumbnail_preview", () => ({ ok: false, error: { code: "bridge_disconnected", message: "gone", recoverable: true } }));
    expect(await code()).toBe("BRIDGE_DISCONNECTED");
    plugin.handlers.set("thumbnail_preview", shot);
    intent("look");
    await tools.beginSession({ intent_id: "look" });
    expect(await code()).toBe("SESSION_ALREADY_ACTIVE");
  });

  it("checks its arguments", () => {
    const { schema } = CULLING_DEFS.find((d) => d.name === "lr_find_duplicates")!;
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `u${i}`);
    expect(schema.safeParse({ uuids: ids(100), time_window_seconds: 86400, max_distance: 64 }).success).toBe(true);
    for (const bad of [{ uuids: ids(1) }, { uuids: ids(101) }, { uuids: ["a", "a"] }, { uuids: ids(2), time_window_seconds: 86401 }, { uuids: ids(2), max_distance: 65 }, { uuids: ids(2), max_distance: 1.5 }]) {
      expect(schema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("groupSamples and rankGroup", () => {
  const sample = (uuid: string, seconds: number, hash: bigint, sharpness = 100, clipped_pct = 0, file = uuid): Sample => ({
    seconds, hash, file, cells: new Uint8Array(256), shown: { uuid, filename: null, capture_time: null, sharpness, sharpness_evened: sharpness, clipped_pct, width: 800, height: 533, stale_possible: false },
  });
  it("wants EVERY pair within both limits, not a chain", () => {
    const names = (g: Sample[][]) => g.map((s) => s.map((x) => x.shown.uuid).join(""));
    expect(names(groupSamples([sample("c", 8, 0n), sample("a", 0, 0n), sample("b", 4, 0n)], 5, 10))).toEqual(["ab", "c"]);
    expect(names(groupSamples([sample("a", 0, 0b0n), sample("b", 0, 0b11n), sample("c", 0, 0b1111n)], 5, 2))).toEqual(["ab", "c"]);
  });
  it("puts less clipping first at equal sharpness, and flags a sharper photo that clips more", () => {
    const why = (g: Sample[]) => rankGroup(g, true) as unknown as Group;
    expect(why([sample("a", 0, 0n, 100, 2), sample("b", 0, 0n, 100, 1)])).toMatchObject({ suggested_keeper: "b", review_reasons: ["small_sharpness_gap"] });
    expect(why([sample("a", 0, 0n, 200, 2), sample("b", 0, 0n, 100, 1)])).toMatchObject({ suggested_keeper: "a", review_reasons: ["more_clipping"] });
    expect(why([sample("a", 0, 0n, 200), sample("b", 0, 0n, 100)])).toMatchObject({ suggested_keeper: "a", needs_review: false, review_reasons: [] });
  });
  it("puts a heavily clipped photo last however sharp, and says it is the sharper one", () => {
    const g = rankGroup([sample("a", 0, 0n, 300, 36), sample("b", 0, 0n, 100, 0)], true) as unknown as Group;
    expect(g).toMatchObject({ suggested_keeper: "b", review_reasons: ["small_sharpness_gap"] });
    expect(g.photos.map((p) => p.uuid)).toEqual(["b", "a"]);
  });
  it("ranks copies by their file: no keeper when the best file has two, a keeper when only another file has", () => {
    const why = (g: Sample[]) => rankGroup(g, true) as unknown as Group;
    expect(why([sample("a", 0, 0n, 300, 0, "one"), sample("b", 0, 0n, 200, 0), sample("c", 0, 0n, 100, 0, "one")])).toMatchObject({ suggested_keeper: null, review_reasons: ["same_capture"], photos: [{ uuid: "a" }, { uuid: "c" }, { uuid: "b" }] });
    expect(why([sample("a", 0, 0n, 100, 0, "one"), sample("b", 0, 0n, 200, 0), sample("c", 0, 0n, 90, 0, "one")])).toMatchObject({ suggested_keeper: "b", review_reasons: [] });
  });
});
