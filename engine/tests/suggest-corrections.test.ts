// Issue #309 group 3: lr_suggest_corrections (tools-corrections.ts) against the Lightroom sim, whose export here is a
// scene drawn in the STORED photo and seen through the photo's own crop (params\crop-frame.ts). What the tool hands on is
// then applied with the code that takes it: lr_crop's cropSettings must level the horizon, and lr_set_upright_guides'
// uprightWrite must put the guides back on the walls. What Lightroom does with either is [unverified].

import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { CULLING_DEFS } from "../src/mcp/defs-culling.js";
import { DEVELOP_DEFS } from "../src/mcp/defs-develop.js";
import { SESSION_DEFS } from "../src/mcp/defs-session.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { suggestCorrections } from "../src/mcp/tools-corrections.js";
import { setUprightGuides } from "../src/mcp/tools-upright.js";
import { cropFrame, cropSettings, uprightWrite, type CropRequest, type UprightGuide } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { SIZE, installScene } from "./helpers/scene-sim.js";
import { ownLeans } from "./helpers/towers.js";
import { client, intent, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

/** The grey of the stored photo at (x, y), in its pixels / 1000. */
let stored: (x: number, y: number) => number;
let tools: Tools;

beforeEach(() => {
  installScene((x, y) => stored(x, y));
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

type Found = {
  dust: Array<{ x: number; y: number; radius: number }>;
  horizon: { degrees: number; lr_crop?: CropRequest; not_usable?: string } | null;
  verticals: { lines: UprightGuide[]; lr_set_upright_guides?: { guides: UprightGuide[] }; not_usable?: string } | null;
};
const look = async () => {
  const out = await tools.call(suggestCorrections, { uuid: lr.uuid });
  return { out, found: out.json as unknown as Found };
};
const accepts = (defs: typeof DEVELOP_DEFS, name: string, args: unknown): boolean => defs.find((d) => d.name === name)!.schema.safeParse(args).success;
/** Sky over ground, the horizon through the middle and falling `degrees` to the right of the photo as stored. */
const horizon = (degrees: number) => (x: number, y: number) => (y - 2 < Math.tan((degrees * Math.PI) / 180) * (x - 3) ? 215 : 90);
/** The same, the ground on the right: level once the stored photo is turned a quarter to the right (BC). */
const upright = (degrees: number) => (x: number, y: number) => (x - 3 < -Math.tan((degrees * Math.PI) / 180) * (y - 2) ? 90 : 215);

describe("lr_suggest_corrections", () => {
  it.each([
    ["an uncropped photo", 3, {}, 3],
    ["a horizon falling to the left", -2, {}, -2],
    ["a cropped photo", 3, { CropLeft: 0.2, CropTop: 0.2, CropRight: 0.9, CropBottom: 0.85 }, 3],
    ["a photo already turned by the crop, too far", 3, { angle: 5 }, -2],
  ])("levels the horizon through our own crop code: %s", async (_name, tilt, crop: Record<string, number>, seen) => {
    stored = horizon(tilt);
    Object.assign(lr.settings, crop["angle"] === undefined ? crop : cropSettings({ angle: crop["angle"] }, cropFrame({}, null), SIZE));
    const { found } = await look();
    expect(found.horizon!.degrees).toBeCloseTo(seen, 0);
    const args = found.horizon!.lr_crop!;
    expect(args.angle).toBeCloseTo(tilt, 0);
    expect(accepts(SESSION_DEFS, "lr_crop", { ...args, rationale: "level" })).toBe(true);
    Object.assign(lr.settings, cropSettings(args, cropFrame(lr.settings, SIZE), SIZE));
    expect((await look()).found.horizon).toBeNull();
    // The wrong sign would double the tilt.
    Object.assign(lr.settings, cropSettings({ angle: tilt - seen - seen }, cropFrame({}, null), SIZE));
    expect(Math.abs((await look()).found.horizon!.degrees)).toBeGreaterThan(3.5);
  });

  it("levels a photo turned a quarter to the right", async () => {
    stored = upright(3);
    lr.settings["orientation"] = "BC";
    const { found } = await look();
    expect(Math.abs(found.horizon!.degrees)).toBeCloseTo(3, 0);
    Object.assign(lr.settings, cropSettings(found.horizon!.lr_crop!, cropFrame(lr.settings, SIZE), SIZE));
    expect((await look()).found.horizon).toBeNull();
  });

  it("hands two leaning walls to lr_set_upright_guides in its own frame, crop included", async () => {
    const left = (y: number) => 1.8 + y / 12;
    const right = (y: number) => 4.4 - y / 10;
    stored = (x, y) => (x > left(y) && x < right(y) ? 60 : 210);
    Object.assign(lr.settings, { CropLeft: 0.1, CropTop: 0.1, CropRight: 0.9, CropBottom: 0.9 });
    const { found } = await look();
    const args = found.verticals!.lr_set_upright_guides!;
    expect(accepts(DEVELOP_DEFS, "lr_set_upright_guides", { uuid: lr.uuid, ...args })).toBe(true);
    const { settings } = uprightWrite(cropFrame(lr.settings, SIZE), args.guides);
    [left, right].forEach((wall, i) => {
      const [x1, y1, x2, y2] = String(settings[`UprightFourSegments_${i}`]).split(",").map(Number) as [number, number, number, number];
      expect(x1 * 6).toBeCloseTo(wall(y1 * 4), 1);
      expect(x2 * 6).toBeCloseTo(wall(y2 * 4), 1);
    });
  });

  it("suggests guides for several photos as lr_set_upright_guides' items, writes nothing, and shows the lines (issue #364)", async () => {
    stored = (x, y) => (x > 1.8 + y / 12 && x < 4.4 - y / 10 ? 60 : 210);
    const warped = "SIM-COPY-1";
    lr.copies.set(warped, { uuid: warped, local_id: 101, copy_name: "B", settings: { ...structuredClone(lr.settings), PerspectiveRotate: 2 } });
    const out = await tools.call(setUprightGuides, { uuids: ["missing", lr.uuid, warped], suggest: true });
    const { photos, items, failed } = out.json as { photos: Array<{ uuid: string; status: string; reason?: string }>; items: Array<{ uuid: string; guides: UprightGuide[] }>; failed: Array<{ uuid: string }> };
    expect(failed.map((f) => f.uuid)).toEqual(["missing"]);
    expect(photos.map((p) => [p.uuid, p.status])).toEqual([[lr.uuid, "suggested"], [warped, "not_usable"]]);
    expect(photos[1]!.reason).toContain("PerspectiveRotate");
    expect(items.map((i) => i.uuid)).toEqual([lr.uuid]);
    expect(accepts(DEVELOP_DEFS, "lr_set_upright_guides", { items })).toBe(true);
    expect(items[0]!.guides).toEqual((await look()).found.verticals!.lines);
    expect(out.image).toBeDefined();
    expect(plugin.received.filter((r) => /^(set_|apply_|create_)/.test(r.name))).toEqual([]);
    stored = () => 128;
    expect((await tools.call(setUprightGuides, { uuids: [lr.uuid], suggest: true })).json["photos"]).toEqual([expect.objectContaining({ status: "nothing_found", reason: expect.stringContaining("No straight edges"), seen: { pieces: 0, agree: 0, longest: 0 } })]);
    stored = (x) => (x > 1.8 && x < 4.4 ? 60 : 210);
    expect((await tools.call(setUprightGuides, { uuids: [lr.uuid], suggest: true })).json["photos"]).toEqual([expect.objectContaining({ status: "straight" })]);
  });

  it("offers lines with letters when the buildings lean differently, and nothing to set as it is (issue #364)", async () => {
    const size = { width: 1200, height: 800 };
    const wall = (from: number, to: number, top: number) => ({ from, to, top, wall: 120, window: 60 });
    const drawn = ownLeans(size, [wall(-0.45, -0.1, 0.1), wall(0.05, 0.4, 0.2)], [-0.03, 0.12]);
    const grey = Array.from({ length: size.width * size.height }, (_, i) => drawn(i % size.width, Math.floor(i / size.width)));
    const at = (v: number, long: number, n: number): number => Math.max(0, Math.min(n - 1, Math.floor((v / long) * n)));
    stored = (x, y) => grey[at(y, SIZE.height / 1000, size.height) * size.width + at(x, SIZE.width / 1000, size.width)]!;
    const { json } = await tools.call(setUprightGuides, { uuids: [lr.uuid], suggest: true });
    const row = (json["photos"] as Array<{ status: string; reason: string; lines: Array<UprightGuide & { line: string }> }>)[0]!;
    expect(row).toMatchObject({ status: "pick_two", reason: expect.stringContaining("ask the user which one") });
    expect(json).toMatchObject({ items: [], next: expect.stringContaining("which two letters you took") });
    expect(row.lines.map((l) => l.line).join("")).toBe("ABCDEFGH".slice(0, row.lines.length));
    const guides = row.lines.slice(0, 2).map(({ line: _, ...guide }) => guide);
    expect(accepts(DEVELOP_DEFS, "lr_set_upright_guides", { items: [{ uuid: lr.uuid, guides }] })).toBe(true);
    const { json: one } = await tools.call(suggestCorrections, { uuid: lr.uuid });
    expect(one).toMatchObject({ verticals: null, pick_two: { lines: row.lines } });
    lr.settings["PerspectiveRotate"] = 2;
    expect((await tools.call(setUprightGuides, { uuids: [lr.uuid], suggest: true })).json["photos"]).toEqual([expect.objectContaining({ status: "not_usable", reason: expect.stringContaining("PerspectiveRotate") })]);
  });

  it("gives no guides read off a preview Transform already warps, and says why", async () => {
    stored = (x, y) => (x > 1.8 + y / 12 && x < 4.4 - y / 10 ? 60 : 210);
    lr.settings["PerspectiveRotate"] = 2;
    const v = (await look()).found.verticals!;
    expect(v.lines).toHaveLength(2);
    expect(v.lr_set_upright_guides).toBeUndefined();
    expect(v.not_usable).toContain("PerspectiveRotate");
  });

  it("says why a level crop cannot be passed on: a mirrored photo, no pixel size", async () => {
    stored = horizon(3);
    lr.settings["orientation"] = "BA";
    const mirrored = (await look()).found.horizon!;
    expect(mirrored.degrees).toBeCloseTo(-3, 0);
    expect(mirrored.lr_crop).toBeUndefined();
    expect(mirrored.not_usable).toContain("mirrored");
    lr.settings["orientation"] = "AB";
    const real = plugin.handlers.get("get_context")!;
    plugin.handlers.set("get_context", async (p, id) => {
      const r = (await real(p, id)) as { ok: true; payload: Record<string, unknown> };
      const { width: _w, height: _h, ...payload } = r.payload;
      return { ok: true, payload };
    });
    expect((await look()).found.horizon!.not_usable).toContain("pixel size");
  });

  it("marks dust on the image, reads one exact export, and changes nothing", async () => {
    stored = (x, y) => (Math.hypot(x - 1.5, y - 1) < 0.06 ? 60 : 200);
    const { out, found } = await look();
    expect(found).toMatchObject({ horizon: null, verticals: null });
    expect(found.dust).toHaveLength(1);
    const [spot] = found.dust;
    expect(spot!.x).toBeCloseTo(0.25, 2);
    expect(spot!.y).toBeCloseTo(0.25, 2);
    const { data, info } = await sharp(out.image!).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([out.json["width"], out.json["height"]]);
    const at = (Math.round(spot!.y * info.height) * info.width + Math.round(spot!.x * info.width + (spot!.radius + 0.006) * info.width)) * info.channels;
    expect(data[at]! - data[at + 1]!).toBeGreaterThan(80); // pink
    const sent = plugin.received.map((r) => r.name);
    expect(sent.filter((n) => n === "export_preview")).toHaveLength(1);
    expect(sent.some((n) => /thumbnail|apply|select|create|delete/.test(n))).toBe(false);
    expect(tools.lastRender()).toBeNull();
  });

  it("fails with the export's own error, on an unknown photo, and while a session is open", async () => {
    stored = () => 128;
    const code = (uuid: string) => tools.call(suggestCorrections, { uuid }).then(() => null, (e: unknown) => toToolError(e).code);
    expect(await code("NO-SUCH-PHOTO")).toBeTruthy();
    plugin.handlers.set("export_preview", () => ({ ok: false, error: { code: "export_failed", message: "disk full", recoverable: true } }));
    expect(await code(lr.uuid)).toBe("EXPORT_FAILED");
    plugin.handlers.set("export_preview", (_p, id) => lrExport(id));
    intent("look");
    await tools.beginSession({ intent_id: "look" });
    expect(await code(lr.uuid)).toBe("SESSION_ALREADY_ACTIVE");
  });

  it("is read-only", () => {
    for (const d of CULLING_DEFS) expect(d.annotations?.readOnlyHint).toBe(true);
  });
});

async function lrExport(id: string) {
  const dir = path.join(tmp, "previews", id);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "p.jpg");
  await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 120, g: 120, b: 120 } } }).jpeg().toFile(file);
  return { ok: true as const, payload: { uuid: lr.uuid, path: file, export_ms: 5 } };
}
