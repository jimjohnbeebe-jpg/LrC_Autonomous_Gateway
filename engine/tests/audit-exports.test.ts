// GitHub issue #401: lr_audit_exports against the simulated Lightroom, on files drawn here.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { writeExportRecord, type RecordPhoto } from "../src/library/index.js";
import { DEVELOP_DEFS } from "../src/mcp/defs-develop.js";
import { EXPORT_CHECK_DEFS } from "../src/mcp/defs-export-check.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { NO_KELVIN } from "../src/mcp/export-odd.js";
import { auditExports, type ExportCheckArgs } from "../src/mcp/tools-export-check.js";
import { segmentScenes } from "../src/mcp/tools-scenes.js";
import { IntentLibrary } from "../src/intents/index.js";
import { settingsHash } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, lr, map, plugin, tmp, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
type Row = Record<string, unknown>;
const EXPORTED = new Date(Date.UTC(2026, 11, 28, 12)).toISOString();
let tools: Tools;
let out: string;
let edited: Set<string>;
let exposure: Map<string, number>;

/** A grey wall with a red thing on it in the same light, `gray` brighter or darker, `warm` more red than blue. */
const draw = (file: string, gray = 128, warm = 0) =>
  sharp({ create: { width: 300, height: 200, channels: 3, background: { r: gray + warm, g: gray, b: gray - warm } } })
    .composite([{ input: Buffer.from(`<svg width="60" height="60"><circle cx="30" cy="30" r="28" fill="rgb(${[192, 32, 48].map((v) => Math.min(255, Math.round((v * gray) / 128))).join()})"/></svg>`), left: 20, top: 20 }])
    .jpeg({ quality: 95 })
    .toFile(file);
const fileOf = (n: number): string => path.join(out, `P${n}.jpg`);
const row = (n: number, bytes: number | null = null): RecordPhoto => ({ uuid: `P${n}`, filename: `P${n}.NEF`, status: "exported", files: [{ path: fileOf(n), status: "written", format: "jpg", width: 300, height: 200, bytes }], settings_hash: settingsHash(lr.settings) });

beforeEach(async () => {
  out = path.join(tmp, "out");
  mkdirSync(out, { recursive: true });
  edited = new Set();
  exposure = new Map();
  const records = path.join(tmp, "records");
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map }), sessionLogDir: logDir, exportRecordDir: records, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  const photos = Array.from({ length: 14 }, (_, i) => ({
    uuid: `P${i + 1}`, local_id: i + 1, filename: `P${i + 1}.NEF`, path: `D:\\P${i + 1}.NEF`, is_virtual_copy: false, rating: 0, capture_time: `t${i}`, capture_seconds: 1000 + i * 10, flag: 0, video: false,
    exposure: { aperture: 4, iso: 100, shutter_speed: 0.004, bias: 0 },
  }));
  plugin.handlers.set("search_photos", (p) => ({ ok: true as const, payload: { count: photos.length, photos: photos.slice(p["offset"] as number, (p["offset"] as number) + (p["limit"] as number)) } }));
  plugin.handlers.set("thumbnail_preview", () => ({ ok: false as const, error: { code: "thumbnail_failed", message: "none", recoverable: true } }));
  plugin.handlers.set("get_settings", (p) => ({ ok: true as const, payload: { uuid: String(p["photo_uuid"]), settings: { ...structuredClone(lr.settings), ...(edited.has(String(p["photo_uuid"])) ? { Contrast2012: 33 } : {}), ...(exposure.has(String(p["photo_uuid"])) ? { Exposure2012: exposure.get(String(p["photo_uuid"])) } : {}) } } }));
  for (let n = 1; n <= 12; n++) await draw(fileOf(n), n === 3 ? 180 : n === 5 ? 80 : 128, n === 7 ? 25 : 0);
  await writeExportRecord(records, { run_id: "r", part: 1, created: EXPORTED, catalog: null, folder: out, requested: { format: "jpeg", preset: null }, engine_version: null, photos: Array.from({ length: 13 }, (_, i) => row(i + 1)) });
});

const clock = (step = 0) => { let t = 0; return { now: () => (t += step), ms: 30_000 }; };
const scenes = async (): Promise<string> => (await tools.call((ctx, a: { collection_id: number }) => segmentScenes(ctx, a, clock()), { collection_id: 7 })).json["scene_id"] as string;
const call = (args: ExportCheckArgs, budget = clock()) => tools.call((ctx, a: ExportCheckArgs) => auditExports(ctx, a, budget), args);
const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (err: unknown) => toToolError(err).code);

describe("lr_audit_exports", () => {
  it("lists the odd files with a typical one beside each, and settings that go into a dry run", async () => {
    const scene_id = await scenes();
    const o = await call({ scene_id });
    expect(o.json).toMatchObject({ complete: true, files: 13, checked: 12, odd: 3, badges: { "EXP+": 1, "EXP-": 1, "WB-WARM": 1, "WB-MAG": 1 }, not_checked: { not_exported: 1, missing: 1 }, files_not_read: [fileOf(13)], pages: 1, sheet: { cols: 4, rows: 2 } });
    const list = Object.fromEntries((o.json["list"] as Row[]).map((r) => [String(r["uuid"]), r])) as Record<string, Row>;
    const now = lr.settings as Record<string, number>;
    const set = (uuid: string) => list[uuid]!["settings"] as Record<string, number>;
    expect(set("P3")["Exposure2012"]).toBeLessThan(now["Exposure2012"]!);
    expect(set("P5")["Exposure2012"]).toBeGreaterThan(now["Exposure2012"]!);
    expect(set("P7")["Temperature"]).toBeLessThan(now["Temperature"]!);
    expect(Object.keys(set("P7")).sort()).toEqual(["Temperature", "Tint"]);
    expect((await sharp(o.image!).metadata()).width).toBeLessThanOrEqual(2000);
    // Exactly what lr_set_develop_settings takes, and nothing written so far.
    const items = Object.values(list).map((r) => ({ uuid: r["uuid"], settings: r["settings"] }));
    expect(DEVELOP_DEFS.find((d) => d.name === "lr_set_develop_settings")!.schema.safeParse({ items, dry_run: true }).success).toBe(true);
    expect(plugin.received.filter((r) => /^(set|apply|reset)_/.test(r.name))).toEqual([]);
  });

  it("gives no settings for a photo changed since its export, nor for a file that was", async () => {
    const scene_id = await scenes();
    edited.add("P3");
    await writeExportRecord(path.join(tmp, "records"), { run_id: "s", part: 1, created: new Date(Date.parse(EXPORTED) + 1000).toISOString(), catalog: null, folder: out, requested: { format: "jpeg", preset: null }, engine_version: null, photos: [row(5, 1), { ...row(7), settings_hash: undefined }] });
    const list = (await call({ scene_id })).json["list"] as Row[];
    expect(list.find((r) => r["uuid"] === "P3")).toMatchObject({ badges: ["EXP+"], no_fix: expect.stringContaining("no longer those of this export") });
    expect(list.find((r) => r["uuid"] === "P5")).toMatchObject({ no_fix: expect.stringContaining("no longer the one") });
    expect(list.find((r) => r["uuid"] === "P7")).toMatchObject({ no_fix: expect.stringContaining("does not say which settings") });
  });

  it("finds a photo whose Exposure is far from its neighbours', and only from the settings it was exported with", async () => {
    const was = (lr.settings as Record<string, number>)["Exposure2012"]!;
    exposure.set("P10", was + 1);
    const again = async (hash: string): Promise<void> => void (await writeExportRecord(path.join(tmp, "records"), { run_id: hash, part: 1, created: new Date(Date.parse(EXPORTED) + 1000).toISOString(), catalog: null, folder: out, requested: { format: "jpeg", preset: null }, engine_version: null, photos: [{ ...row(10), settings_hash: hash }] }));
    const p10 = async () => ((await call({ scene_id: await scenes() })).json["list"] as Row[]).find((r) => r["uuid"] === "P10");
    expect(await p10()).toBeUndefined();
    await again(settingsHash({ ...lr.settings, Exposure2012: was + 1 }));
    expect(await p10()).toMatchObject({ badges: ["EXP+"], exposure_set: { this: was + 1, neighbors: was }, settings: { Exposure2012: was } });
  });

  it("a raw Lightroom gives no temperature for: exposure is proposed, white balance is not, and a temperature added later is no edit", async () => {
    const full = structuredClone(lr.settings);
    const { Temperature, Tint, ...none } = full as Row;
    lr.settings = { ...none, WhiteBalance: "As Shot", CameraProfile: "Adobe Standard" };
    await writeExportRecord(path.join(tmp, "records"), { run_id: "s", part: 1, created: new Date(Date.parse(EXPORTED) + 1000).toISOString(), catalog: null, folder: out, requested: { format: "jpeg", preset: null }, engine_version: null, photos: [row(3), row(7)] });
    const first = (await call({ scene_id: await scenes() })).json;
    const of = (j: Row, uuid: string) => (j["list"] as Row[]).find((r) => r["uuid"] === uuid) as Row;
    expect(Object.keys(of(first, "P3")["settings"] as Row)).toEqual(["Exposure2012"]);
    expect(of(first, "P7")).toMatchObject({ by_hand: [NO_KELVIN] });
    expect(of(first, "P7")).not.toHaveProperty("settings");
    // Lightroom has worked the photo out: the same check now has a proposal.
    Object.assign(lr.settings, { Temperature, Tint });
    expect(Object.keys(of((await call({ audit_id: first["audit_id"] as string })).json, "P7")["settings"] as Row).sort()).toEqual(["Temperature", "Tint"]);
    // A temperature the user set is an edit.
    lr.settings["WhiteBalance"] = "Custom";
    expect(of((await call({ audit_id: first["audit_id"] as string })).json, "P7")).toMatchObject({ no_fix: expect.stringContaining("no longer those of this export") });
  });

  it("keeps the undo of the write before it (Greptile, PR #462)", async () => {
    const scene_id = await scenes();
    const write = { uuid: "P1", before: {}, after: {}, compare: [] };
    const held = (change?: typeof write) => tools.call(async (ctx, _a: object) => {
      if (change) ctx.lastWrite = change;
      return { json: { write: ctx.lastWrite } };
    }, {});
    await held(write);
    await call({ scene_id });
    expect((await held()).json["write"]).toBe(write);
  });

  it("goes on where a call stopped, and shows a page again without reading", async () => {
    const scene_id = await scenes();
    let j = (await call({ scene_id }, clock(31_000))).json;
    const audit_id = j["audit_id"] as string;
    let calls = 1;
    for (; j["complete"] === false; calls++) {
      expect(j["next"]).toContain(audit_id);
      j = (await call({ audit_id }, clock(31_000))).json;
    }
    expect([calls, j["odd"]]).toEqual([4, 3]);
    rmSync(out, { recursive: true });
    const again = await call({ audit_id });
    expect(again.json).toMatchObject({ odd: 3 });
    expect(again.image).toBeUndefined();
    expect(await codeOf(call({ audit_id, page: 2 }))).toBe("INVALID_ARGUMENTS");
    expect(await codeOf(call({ audit_id: "other" }))).toBe("AUDIT_EXPIRED");
  });

  it("says when nothing stands out, a file does not open, or no record names the photos", async () => {
    const scene_id = await scenes();
    for (const n of [3, 5, 7]) await draw(fileOf(n));
    writeFileSync(fileOf(12), "no picture");
    expect((await call({ scene_id })).json).toMatchObject({ odd: 0, checked: 11, not_checked: { unreadable: 1 } });
    expect(await codeOf(call({ scene_id, folder: "D:\\Elsewhere" }))).toBe("NO_EXPORTS");
    expect(await codeOf(call({ scene_id: "other" }))).toBe("SCENES_EXPIRED");
  });

  it("takes the scenes or an earlier check, not both or neither", () => {
    const ok = (a: unknown): boolean => EXPORT_CHECK_DEFS[0]!.schema.safeParse(a).success;
    expect([{ scene_id: "a" }, { audit_id: "a", page: 2 }, { scene_id: "a", folder: "D:\\x" }].map(ok)).toEqual([true, true, true]);
    expect([{}, { scene_id: "a", audit_id: "b" }, { audit_id: "b", folder: "D:\\x" }].map(ok)).toEqual([false, false, false]);
  });
});
