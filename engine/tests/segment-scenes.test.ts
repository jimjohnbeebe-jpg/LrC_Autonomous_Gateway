// GitHub issue #401: lr_segment_scenes against the simulated Lightroom (the Lua side is plugin\spec\PhotoLight_spec.lua).

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { SCENE_DEFS } from "../src/mcp/defs-scenes.js";
import { toToolError } from "../src/mcp/index.js";
import { segmentScenes, type ScenesArgs } from "../src/mcp/tools-scenes.js";
import { plugin, sent, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
type Listed = Record<string, unknown>;
let photos: Listed[];
let noPreview: Set<string>;
const day: Buffer[] = [];

/** Ten frames in daylight, ten in a dark room, a video, and one without a capture time. */
const listed = (n: number, more: Listed = {}): Listed => ({
  uuid: `P${n}`, local_id: n, filename: `P${n}.NEF`, path: `D:\\P${n}.NEF`, is_virtual_copy: false, rating: 0, capture_time: `t${n}`, capture_seconds: 1000 + n * 10, flag: 0, video: false,
  exposure: { aperture: 4, iso: n <= 10 ? 100 : 6400, shutter_speed: 0.004, bias: 0 }, ...more,
});
beforeEach(async () => {
  photos = [...Array.from({ length: 20 }, (_, i) => listed(i + 1)), listed(21, { video: true }), listed(22, { capture_seconds: false })];
  noPreview = new Set();
  if (day.length === 0) {
    const g = Buffer.from(Array.from({ length: 300 * 200 * 3 }, (_, i) => 60 + (Math.floor(i / 3) % 120)));
    day.push(await sharp(g, { raw: { width: 300, height: 200, channels: 3 } }).jpeg().toBuffer());
  }
  plugin.handlers.set("search_photos", (p) => ({ ok: true as const, payload: { count: photos.length, photos: photos.slice(p["offset"] as number, (p["offset"] as number) + (p["limit"] as number)) } }));
  let file = 0;
  plugin.handlers.set("thumbnail_preview", (p) => {
    const uuid = String(p["photo_uuid"]);
    if (noPreview.has(uuid)) return { ok: false as const, error: { code: "thumbnail_failed", message: "none", recoverable: true } };
    const at = path.join(tmp, "previews", `scene-${file++}.jpg`);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, day[0] as Buffer);
    return { ok: true as const, payload: { path: at, uuid, export_ms: 1 } };
  });
});

const clock = (step = 0) => { let t = 0; return { now: () => (t += step), ms: 30_000 }; };
const call = (args: ScenesArgs, budget = clock()) => tools.call((ctx, a: ScenesArgs) => segmentScenes(ctx, a, budget), args);
const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);

describe("lr_segment_scenes", () => {
  it("cuts a collection by its light and shows a row per scene, reading only cached previews", async () => {
    photos[4]!["rating"] = 4;
    const out = await call({ collection_id: 7 });
    expect(out.json).toMatchObject({ complete: true, photos: 20, scenes: 2, left_out: { videos: 1, no_capture_time: 1 }, page: 1, pages: 1, sheet: { cols: 6, rows: 2 } });
    expect(out.json["list"]).toMatchObject([
      { scene: 1, photos: 10, from: "t1", to: "t10", starts_because: "start", key_photo: { uuid: "P5", because: "starred" } },
      { scene: 2, photos: 10, from: "t11", starts_because: "light", key_photo: { because: "typical" } },
    ]);
    expect(Math.max((await sharp(out.image!).metadata()).width, (await sharp(out.image!).metadata()).height)).toBeLessThanOrEqual(2000);
    expect(sent("search_photos")[0]).toMatchObject({ collection_id: 7, light: true, offset: 0 });
    expect(sent("export_preview")).toHaveLength(0);
  });

  it("goes on where a call stopped, then cuts again without reading anything", async () => {
    let j = (await call({ collection_id: 7 }, clock(31_000))).json;
    expect(j).toMatchObject({ complete: false, photos: 22, listed: 22 });
    const scene_id = j["scene_id"] as string;
    let calls = 1;
    while (j["complete"] === false) {
      expect(j["next"]).toContain(scene_id);
      j = (await call({ scene_id }, clock(31_000))).json;
      calls++;
    }
    expect([calls, sent("search_photos").length, sent("thumbnail_preview").length]).toEqual([21, 1, 20]);
    expect((await call({ scene_id, sensitivity: "few" })).json).toMatchObject({ options: { sensitivity: "few" }, scenes: 2 });
    const { shown } = (await call({ scene_id, show: 2, limit: 3 })).json as { shown: Listed };
    expect(shown).toMatchObject({ scene: 2, photos: 10, has_more: true, list: [{ uuid: "P11" }, { uuid: "P12" }, { uuid: "P13" }] });
    expect(sent("thumbnail_preview")).toHaveLength(20);
    expect(await codeOf(call({ scene_id, show: 9 }))).toBe("INVALID_ARGUMENTS");
    expect(await codeOf(call({ scene_id: "other" }))).toBe("SCENES_EXPIRED");
  });

  it("does without previews, and asks for fewer after eight in a row", async () => {
    noPreview = new Set(photos.map((p) => String(p["uuid"])));
    const out = await call({ folder: "D:\\Shoot" });
    expect(out.json).toMatchObject({ complete: true, scenes: 2, no_preview: 20 });
    expect(out.image).toBeUndefined();
    expect(sent("thumbnail_preview").map((p) => p["photo_uuid"])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 18, 20].map((n) => `P${n}`));
  });

  it("renders the photo without a preview that belongs on the sheet, such as one just edited", async () => {
    noPreview = new Set(["P1"]);
    let file = 0;
    plugin.handlers.set("export_preview", (p) => {
      const at = path.join(tmp, "previews", `exact-${file++}.jpg`);
      writeFileSync(at, day[0] as Buffer);
      return { ok: true as const, payload: { path: at, uuid: String(p["photo_uuid"]), export_ms: 1 } };
    });
    const { json } = await call({ collection_id: 7 });
    expect(json).toMatchObject({ complete: true, no_preview: 1 });
    expect(json["no_preview_note"]).not.toContain("blank");
    expect(sent("export_preview").map((p) => p["photo_uuid"])).toEqual(["P1"]);
    await call({ scene_id: json["scene_id"] as string });
    expect(sent("export_preview")).toHaveLength(1);
  });

  it("turns to the other blank photos after those whose render failed", async () => {
    noPreview = new Set([1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20].map((n) => `P${n}`));
    plugin.handlers.set("export_preview", () => ({ ok: false as const, error: { code: "export_failed", message: "no original", recoverable: false } }));
    const { json } = await call({ collection_id: 7 });
    const asked = (): string[] => sent("export_preview").map((p) => String(p["photo_uuid"]));
    expect(asked()).toHaveLength(6);
    await call({ scene_id: json["scene_id"] as string });
    expect(new Set(asked()).size).toBeGreaterThan(6);
  });

  it("finds the previews that come after a stretch without any", async () => {
    photos = Array.from({ length: 60 }, (_, i) => listed(i + 1));
    noPreview = new Set(Array.from({ length: 30 }, (_, i) => `P${i + 1}`));
    const out = await call({ collection_id: 7 });
    expect(out.json).toMatchObject({ complete: true, no_preview: 30 });
    expect(out.image).toBeDefined();
    const asked = sent("thumbnail_preview").map((p) => p["photo_uuid"]);
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked).toHaveLength(8 + 2 + 30); // eight, P18, the last one before P31 on the way back, and P31 to P60
  });

  it("refuses a selection whose order changed between two pages", async () => {
    const all = Array.from({ length: 620 }, (_, i) => listed(i + 1));
    let page = 0;
    plugin.handlers.set("get_selection", (p) => {
      const offset = (p["offset"] as number | undefined) ?? 0;
      const order = page++ === 0 ? all : [all[600]!, ...all.filter((_, i) => i !== 600)];
      return { ok: true as const, payload: { count: 620, offset, photos: order.slice(offset, offset + 500) } };
    });
    expect(await codeOf(call({}))).toBe("LIST_CHANGED");
  });

  it("refuses a list that changed, too many photos, and an old plugin", async () => {
    photos = photos.map(({ capture_seconds: _c, ...p }) => p);
    expect(await codeOf(call({ collection_id: 7 }))).toBe("PLUGIN_TOO_OLD");
    plugin.handlers.set("search_photos", () => ({ ok: true as const, payload: { count: 5001, photos: [] } }));
    expect(await codeOf(call({ collection_id: 7 }))).toBe("TOO_MANY_PHOTOS");
    let count = 600;
    plugin.handlers.set("search_photos", () => ({ ok: true as const, payload: { count: count++, photos: [listed(1)] } }));
    expect(await codeOf(call({ collection_id: 7 }))).toBe("LIST_CHANGED");
  });

  it("reads a selection of over 500 photos page by page", async () => {
    const all = Array.from({ length: 620 }, (_, i) => listed(i + 1));
    plugin.handlers.set("get_selection", (p) => ({ ok: true as const, payload: { count: 620, offset: (p["offset"] as number | undefined) ?? 0, photos: all.slice((p["offset"] as number | undefined) ?? 0, ((p["offset"] as number | undefined) ?? 0) + 500) } }));
    noPreview = new Set(all.map((p) => String(p["uuid"])));
    expect((await call({})).json).toMatchObject({ complete: true, photos: 620 });
    plugin.handlers.set("get_selection", () => ({ ok: true as const, payload: { count: 620, photos: all.slice(0, 500) } }));
    expect(await codeOf(call({}))).toBe("PLUGIN_TOO_OLD");
  });

  it("shows the photos as one scene when asked, and cuts them again when asked for a cut", async () => {
    const first = (await call({ collection_id: 7 })).json;
    const scene_id = first["scene_id"] as string;
    expect(Number(first["scenes"])).toBeGreaterThan(1);
    expect((await call({ scene_id, one_scene: true })).json).toMatchObject({ scenes: 1, options: { one_scene: true } });
    expect((await call({ scene_id })).json).toMatchObject({ scenes: 1 });
    expect((await call({ scene_id, sensitivity: "normal" })).json).toMatchObject({ scenes: first["scenes"], options: { one_scene: false } });
    expect((await call({ collection_id: 7, one_scene: true })).json).toMatchObject({ scenes: 1 });
    expect(SCENE_DEFS[0]!.schema.safeParse({ one_scene: true, sensitivity: "few" }).success).toBe(false);
  });

  it("takes only arguments that belong together", () => {
    const { schema } = SCENE_DEFS[0]!;
    const ok = (args: unknown): boolean => schema.safeParse(args).success;
    expect([ok({}), ok({ folder: "D:\\a", include_subfolders: true }), ok({ scene_id: "x", show: 1, limit: 5 })]).toEqual([true, true, true]);
    expect([ok({ scene_id: "x", folder: "D:\\a" }), ok({ show: 1, page: 2 }), ok({ limit: 5 }), ok({ include_subfolders: true }), ok({ collection: "a", collection_id: 1 })]).toEqual([false, false, false, false, false]);
  });
});
