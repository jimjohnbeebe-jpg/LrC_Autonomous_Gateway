// lr_sync_scenes (GitHub issue #401) against the simulated Lightroom: the plan, the writing over several calls and after a restart.

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { SYNC_SCENE_DEFS } from "../src/mcp/defs-sync-scenes.js";
import { withCallContext } from "../src/mcp/call-context.js";
import { PlanFile } from "../src/mcp/scene-plan-file.js";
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

  it("goes from one picked photo to the other across a cut, with one_scene", async () => {
    edit(1, { Contrast2012: 0 });
    edit(15, { Contrast2012: 40 });
    const scenes = [{ scene: 1, source: photo(1).uuid, ramp_to: photo(15).uuid }];
    expect(await code(call({ scene_id, scenes }))).toBe("INVALID_ARGUMENTS");
    const plan = await call({ scene_id, scenes, one_scene: true });
    expect(plan).toMatchObject({ photos: 13 });
    expect(plan["scenes"]).toHaveLength(1);
    await call({ plan_id: String(plan["plan_id"]) });
    const contrast = shots.map((s) => copy(s.uuid)["Contrast2012"] as number);
    expect(contrast).toEqual([...contrast].sort((a, b) => a - b));
    // The cut itself is as it was.
    expect((await call({ scene_id }))["scenes"]).toHaveLength(2);
  });

  it("takes the shift back from a photo of later light, which it would make too bright, and leaves a near one alone", async () => {
    // Two frames let in half as much: one 10 s after the edited photo, one 100 s after it. Rendered, both look like the edited one.
    [shots[1]!.shutter, shots[4]!.seconds, shots[4]!.shutter, shots[5]!.seconds] = [0.002, 100, 0.002, 110];
    shots[3]!.shutter = 0.004;
    scene_id = await cut();
    edit(1, { Contrast2012: 30, Exposure2012: 0.5 });
    const plan = await call({ scene_id, scenes: [{ scene: 1, source: photo(1).uuid }] });
    expect(plan).toMatchObject({ photos: 5, scenes: [{ exposure_shift: { least: 0, most: 1 }, shift_checked_on_render: 1 }] });
    expect(await call({ plan_id: plan["plan_id"] as string })).toMatchObject({ complete: true, written: 5, shift_held_back: 1 });
    expect(copy(photo(2).uuid)["Exposure2012"]).toBeCloseTo(1.5);
    // The simulated tones answer Exposure more weakly than Lightroom's, so about half of the shift is left here.
    expect(copy(photo(5).uuid)["Exposure2012"]).toBeLessThan(1.15);
    expect(sent("export_preview")).toHaveLength(2);
  });

  it("checks the shift after all when the call was cut off before its render", async () => {
    [shots[4]!.seconds, shots[4]!.shutter, shots[5]!.seconds, shots[3]!.shutter] = [100, 0.002, 110, 0.004];
    scene_id = await cut();
    edit(1, { Contrast2012: 30, Exposure2012: 0.5 });
    const plan_id = await planned({ scenes: [{ scene: 1, source: photo(1).uuid }] });
    const real = plugin.handlers.get("export_preview")!;
    plugin.handlers.set("export_preview", (p, id) => (p["photo_uuid"] === photo(5).uuid ? { ok: false as const, error: { code: "BRIDGE_DISCONNECTED", message: "gone", recoverable: true } } : real(p, id)));
    expect(await code(call({ plan_id }))).toBe("BRIDGE_DISCONNECTED");
    expect(copy(photo(5).uuid)["Exposure2012"]).toBeCloseTo(1.5);
    photo(5).edited = true; // by that attempt
    plugin.handlers.set("export_preview", real);
    plugin.handlers.set("list_snapshots", (p) => ({ ok: true as const, payload: { uuid: p["photo_uuid"], snapshots: [] } }));
    start();
    expect(await call({ plan_id })).toMatchObject({ complete: true, done: 5, shift_held_back: 1 });
    expect(copy(photo(5).uuid)["Exposure2012"]).toBeLessThan(1.15);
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
    plugin.handlers.set("list_snapshots", (p) => ({ ok: true as const, payload: { uuid: p["photo_uuid"], snapshots: [] } }));
    plugin.handlers.set("create_snapshot", make);
    expect(await call({ plan_id, retry_failed: true })).toMatchObject({ written: 1, done: 5 });
  });
});

describe("lr_sync_scenes, between two calls", () => {
  const shots1 = (): number[] => [2, 3, 4, 5, 6];
  const snapshots = new Map<string, Array<{ id: string; name: string }>>();
  /** Each snapshot as Lightroom keeps it: one of the same name takes the place of the one before. */
  const taken: string[] = [];
  let plan_id: string;
  beforeEach(async () => {
    snapshots.clear();
    taken.length = 0;
    const make = plugin.handlers.get("create_snapshot")!;
    plugin.handlers.set("create_snapshot", async (p, id) => {
      const uuid = String(p["photo_uuid"]);
      snapshots.set(uuid, [{ id: "S", name: String(p["name"]) }]);
      taken.push(`${uuid} ${String(copy(uuid)["Contrast2012"])}`);
      return make(p, id);
    });
    plugin.handlers.set("list_snapshots", (p) => ({ ok: true as const, payload: { uuid: p["photo_uuid"], snapshots: snapshots.get(String(p["photo_uuid"])) ?? [] } }));
    for (const n of shots1()) copy(photo(n).uuid)["Contrast2012"] = 1;
    edit(1, { Contrast2012: 30 });
    plan_id = (await call({ scene_id, scenes: [{ scene: 1, source: photo(1).uuid }] }))["plan_id"] as string;
  });
  const one = (args: Partial<SyncScenesArgs> = {}): Promise<Json> => call({ plan_id, ...args }, clock(31_000));

  it("leaves a photo alone that the user edited or rejected after the plan", async () => {
    await one();
    edit(3, { Contrast2012: -20 });
    photo(4).flag = -1;
    expect(await call({ plan_id })).toMatchObject({ complete: true, written: 2, done: 3, failed: { count: 2, photos: [{ uuid: photo(3).uuid, code: "EDITED_SINCE" }, { uuid: photo(4).uuid, code: "REJECTED_SINCE" }] } });
    expect([copy(photo(3).uuid)["Contrast2012"], copy(photo(4).uuid)["Contrast2012"]]).toEqual([-20, 1]);
  });

  it("writes nothing for a call that was cancelled before it began, and nothing after a cancel", async () => {
    const stop = new AbortController();
    const make = plugin.handlers.get("create_snapshot")!;
    stop.abort();
    const during = (signal: AbortSignal): Promise<unknown> => withCallContext({ progressToken: false, signal }, () => engine.call((ctx, a: SyncScenesArgs) => syncScenes(ctx, a), { plan_id })).catch(() => undefined);
    await during(stop.signal);
    expect(taken).toEqual([]);
    const later = new AbortController();
    plugin.handlers.set("create_snapshot", (p, id) => { later.abort(); return make(p, id); });
    await during(later.signal);
    expect(taken).toHaveLength(1);
  });

  it("keeps the first snapshot when a photo that was half written is tried again", async () => {
    const uuid = photo(2).uuid;
    const apply = plugin.handlers.get("apply_settings")!;
    plugin.handlers.set("apply_settings", (p) => {
      copy(String(p["photo_uuid"]))["Contrast2012"] = 12; // Lightroom took part of it
      return { ok: false as const, error: { code: "write_error", message: "half", recoverable: false } };
    });
    expect(await one()).toMatchObject({ written: 0, failed: { count: 1 } });
    photo(2).edited = true; // by that attempt
    plugin.handlers.set("apply_settings", apply);
    start();
    expect(await call({ plan_id, retry_failed: true })).toMatchObject({ complete: true, written: 5 });
    expect(taken.filter((t) => t.startsWith(`${uuid} `))).toEqual([`${uuid} 1`]);
    expect(copy(uuid)["Contrast2012"]).toBe(30);
  });

  it("does not try a half written photo again once the user has changed it", async () => {
    const make = plugin.handlers.get("create_snapshot")!;
    plugin.handlers.set("create_snapshot", () => ({ ok: false as const, error: { code: "snapshot_failed", message: "no", recoverable: false } }));
    await one();
    plugin.handlers.set("create_snapshot", make);
    edit(2, { Contrast2012: -7 });
    expect(await one({ retry_failed: true })).toMatchObject({ written: 0, failed: { photos: [{ uuid: photo(2).uuid, code: "EDITED_SINCE" }] } });
    expect(copy(photo(2).uuid)["Contrast2012"]).toBe(-7);
  });

  it("does not try a photo again whose settings cannot be read, and looks again later", async () => {
    const [make, read] = [plugin.handlers.get("create_snapshot")!, plugin.handlers.get("get_settings")!];
    plugin.handlers.set("create_snapshot", () => ({ ok: false as const, error: { code: "snapshot_failed", message: "no", recoverable: false } }));
    await one();
    plugin.handlers.set("create_snapshot", make);
    edit(2, { Contrast2012: -7 });
    let fails = 1;
    plugin.handlers.set("get_settings", (p, id) => (p["photo_uuid"] === photo(2).uuid && fails-- > 0 ? { ok: false as const, error: { code: "read_failed", message: "no", recoverable: true } } : read(p, id)));
    expect(await one({ retry_failed: true })).toMatchObject({ written: 0, failed: { photos: [{ uuid: photo(2).uuid, code: "NOT_READ" }] } });
    expect(copy(photo(2).uuid)["Contrast2012"]).toBe(-7);
    expect(await one({ retry_failed: true })).toMatchObject({ failed: { photos: [{ code: "EDITED_SINCE" }] } });
  });

  it("after a crash, counts a photo that has the look as done and writes one that was not reached", async () => {
    const real = PlanFile.prototype.add;
    PlanFile.prototype.add = () => { throw new Error("the engine stopped here"); };
    try {
      await one().catch(() => undefined);
    } finally {
      PlanFile.prototype.add = real;
    }
    expect(copy(photo(2).uuid)["Contrast2012"]).toBe(30);
    photo(2).edited = true;
    start();
    expect(await call({ plan_id })).toMatchObject({ complete: true, written: 4, done: 5 });
    expect(taken).toHaveLength(5);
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
