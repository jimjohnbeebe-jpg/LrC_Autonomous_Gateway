// lr_sync_scenes (GitHub issue #401) against the simulated Lightroom: the plan, the writing over several calls and after a restart.

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { SYNC_SCENE_DEFS } from "../src/mcp/defs-sync-scenes.js";
import { TOOL_DEFS, Tools, toToolError } from "../src/mcp/index.js";
import { segmentScenes } from "../src/mcp/tools-scenes.js";
import { syncScenes, type SyncScenesArgs } from "../src/mcp/tools-sync-scenes.js";
import { IntentLibrary } from "../src/intents/index.js";
import { PreviewService } from "../src/preview/index.js";
import { addCopy, client, logDir, lr, map, plugin, sent, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
type Json = Record<string, unknown>;
type Shot = { uuid: string; flag: number; edited: boolean; seconds: number; shutter: number };
let shots: Shot[];
let scene_id: string;
/** As the engine starts anew: nothing kept in memory. */
let engine: Tools;

const start = (): void => {
  engine = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir: path.join(tmp, "none") }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
};
const copy = (uuid: string): Json => lr.copies.get(uuid)!.settings as Json;
const photo = (n: number): Shot => shots[n - 1]!;
const edit = (n: number, changes: Json): void => {
  photo(n).edited = true;
  Object.assign(copy(photo(n).uuid), changes);
};
const clock = (step = 0) => { let t = 0; return { now: () => (t += step), ms: 30_000 }; };
const call = async (args: SyncScenesArgs, budget = clock()): Promise<Json> => (await engine.call((ctx, a: SyncScenesArgs) => syncScenes(ctx, a, budget), args)).json;
const code = (p: Promise<unknown>): Promise<string> => p.then(() => "no error", (err: unknown) => toToolError(err).code);
const cut = async (): Promise<string> => (await engine.call((ctx, a: { collection_id: number }) => segmentScenes(ctx, a), { collection_id: 1 })).json["scene_id"] as string;

/** Scene 1: six photos in one light, one of them let in 1/2 as much. Scene 2, an hour and a half later: a sunset of nine, two stops. */
beforeEach(async () => {
  shots = Array.from({ length: 15 }, (_, i) => ({ uuid: addCopy(i + 1), flag: 0, edited: false, seconds: i < 6 ? i * 10 : 6000 + (i - 6) * 120, shutter: i < 6 ? (i === 3 ? 0.002 : 0.004) : 0.004 * 2 ** (Math.round((i - 6) * 0.75) / 3) }));
  plugin.handlers.set("search_photos", (p) => {
    const criteria = JSON.stringify(p["criteria"]);
    const found = shots.filter((s) => (criteria.includes("hasAdjustments") ? s.edited : criteria.includes('"pick"') ? s.flag === -1 : true));
    return {
      ok: true as const,
      payload: { count: found.length, photos: found.slice(p["offset"] as number).map((s) => ({ uuid: s.uuid, local_id: 1, filename: `${s.uuid}.NEF`, path: `D:\\${s.uuid}.NEF`, is_virtual_copy: false, rating: 0, capture_time: "t", capture_seconds: s.seconds, flag: s.flag, video: false, exposure: { shutter_speed: s.shutter, aperture: 4, iso: 100, bias: 0 } })) },
    };
  });
  plugin.handlers.set("thumbnail_preview", () => ({ ok: false as const, error: { code: "thumbnail_failed", message: "none", recoverable: true } }));
  start();
  scene_id = await cut();
});

describe("lr_sync_scenes, the plan", () => {
  it("writes nothing, and says which photo of which scene waits for an edit", async () => {
    const out = await call({ scene_id });
    expect(out).toMatchObject({ photos: 0, scenes: [], waiting: [{ scene: 1, photos: 6, edit: [{}] }, { scene: 2, photos: 9, edit: [{ uuid: photo(7).uuid }, { uuid: photo(15).uuid }] }] });
    expect(out).not.toHaveProperty("plan_id");
  });

  it("copies one edited photo, blends two of a drifting scene, and leaves edited and rejected ones alone", async () => {
    edit(1, { Contrast2012: 30 });
    edit(2, { Contrast2012: 5 });
    photo(3).flag = -1;
    edit(7, { Contrast2012: 0 });
    edit(15, { Contrast2012: 40 });
    const out = await call({ scene_id, scenes: [{ scene: 1, source: photo(1).uuid }, { scene: 2 }] });
    expect(out).toMatchObject({
      photos: 3 + 7,
      plan_id: expect.any(String),
      scenes: [
        { scene: 1, look: "copy", photos: 3, already_edited: 1, rejected: 1, exposure_shift: { least: 0, most: 1 } },
        { scene: 2, look: "ramp", source: { uuid: photo(7).uuid }, ramp_to: { uuid: photo(15).uuid }, photos: 7 },
      ],
    });
    expect(sent("apply_settings")).toHaveLength(0);
    expect(sent("create_snapshot")).toHaveLength(0);
    expect(await call({ scene_id, scenes: [{ scene: 1, source: photo(1).uuid }], edited_photos: "replace", include_rejected: true, match_exposure: false })).toMatchObject({ photos: 5, match_exposure: false });
  });

  it("asks which of several edited photos to copy, and refuses one of another scene", async () => {
    edit(5, {});
    edit(6, {});
    expect(await call({ scene_id, scenes: [{ scene: 1 }] })).toMatchObject({ photos: 0, waiting: [{ why: expect.stringContaining("2 photos of this scene are edited") }] });
    expect(await code(call({ scene_id, scenes: [{ scene: 1, source: photo(9).uuid }] }))).toBe("INVALID_ARGUMENTS");
    expect(await code(call({ scene_id, scenes: [{ scene: 3 }] }))).toBe("INVALID_ARGUMENTS");
  });
});

describe("lr_sync_scenes, the writing", () => {
  const planned = async (args: Partial<SyncScenesArgs> = {}): Promise<string> => (await call({ scene_id, ...args }))["plan_id"] as string;

  it("goes on after a restart where it stopped, each photo once, with a snapshot and the exposure of its frame", async () => {
    edit(1, { Contrast2012: 30, Exposure2012: 0.5 });
    const plan_id = await planned({ scenes: [{ scene: 1, source: photo(1).uuid }] });
    let out = await call({ plan_id }, clock(31_000));
    expect(out).toMatchObject({ complete: false, written: 1, done: 1, left: 4 });
    start();
    for (let i = 0; out["complete"] === false && i < 9; i++) out = await call({ plan_id }, clock(31_000));
    expect(out).toMatchObject({ complete: true, done: 5, left: 0 });
    expect(sent("create_snapshot").map((p) => p["photo_uuid"])).toEqual([2, 3, 4, 5, 6].map((n) => photo(n).uuid));
    expect([2, 4].map((n) => [copy(photo(n).uuid)["Contrast2012"], copy(photo(n).uuid)["Exposure2012"]])).toEqual([[30, 0.5], [30, 1.5]]);
    expect(copy(photo(8).uuid)["Contrast2012"]).not.toBe(30);
    expect(await call({ plan_id })).toMatchObject({ complete: true, written: 0 });
  });

  it("goes smoothly from the first photo's look to the last one's", async () => {
    edit(7, { Contrast2012: 0, Exposure2012: 0 });
    edit(15, { Contrast2012: 40, Exposure2012: 1 });
    await call({ plan_id: await planned({ scenes: [{ scene: 2 }] }) });
    const contrast = shots.slice(6).map((s) => copy(s.uuid)["Contrast2012"] as number);
    expect(contrast).toEqual([...contrast].sort((a, b) => a - b));
    expect(new Set(contrast).size).toBe(9);
  });

  it("stops when the edited photo changed after the plan, and in another catalog", async () => {
    edit(1, { Contrast2012: 30 });
    const plan_id = await planned({ scenes: [{ scene: 1, source: photo(1).uuid }] });
    copy(photo(1).uuid)["Contrast2012"] = 31;
    expect(await code(call({ plan_id }))).toBe("SOURCE_CHANGED");
    expect(sent("create_snapshot")).toHaveLength(0);
    expect(await code(call({ plan_id: "00000000-0000-4000-8000-000000000000" }))).toBe("PLAN_NOT_FOUND");
  });

  it("lists a locked photo, writes the others, and tries it again only when asked", async () => {
    edit(1, { Contrast2012: 30 });
    const plan_id = await planned({ scenes: [{ scene: 1, source: photo(1).uuid }] });
    const make = plugin.handlers.get("create_snapshot")!;
    plugin.handlers.set("create_snapshot", (p, id) => (p["photo_uuid"] === photo(3).uuid ? { ok: false as const, error: { code: "edit_protected", message: "locked", recoverable: false } } : make(p, id)));
    expect(await call({ plan_id })).toMatchObject({ complete: true, written: 4, failed: { count: 1, photos: [{ uuid: photo(3).uuid, code: "EDIT_PROTECTED" }] } });
    expect(await call({ plan_id })).toMatchObject({ written: 0, failed: { count: 1 } });
    plugin.handlers.set("create_snapshot", make);
    expect(await call({ plan_id, retry_failed: true })).toMatchObject({ written: 1, done: 5 });
  });
});

it("takes a scene to plan or a plan to write, not both", () => {
  const { schema } = SYNC_SCENE_DEFS[0]!;
  const ok = (a: Json): boolean => schema.safeParse(a).success;
  const plan_id = "00000000-0000-4000-8000-000000000000";
  expect([ok({ scene_id: "x" }), ok({ plan_id }), ok({ plan_id, retry_failed: true })]).toEqual([true, true, true]);
  expect([ok({}), ok({ scene_id: "x", plan_id }), ok({ plan_id, match_exposure: false }), ok({ scene_id: "x", scenes: [{ scene: 1, ramp_to: "b" }] }), ok({ scene_id: "x", scenes: [{ scene: 1 }, { scene: 1 }] }), ok({ plan_id: "../x" })]).toEqual([false, false, false, false, false, false]);
  expect(TOOL_DEFS.some((d) => d.name === "lr_sync_scenes")).toBe(true);
  expect(tools).toBeDefined();
});
