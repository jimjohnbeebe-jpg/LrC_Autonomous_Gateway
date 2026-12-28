// GitHub issue #401, the check of exported files: what is measured of a file, which file is odd, what would bring it back,
// and which file is a photo's newest.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { newestExports, writeExportRecord, type RecordPhoto } from "../src/library/index.js";
import { correction, oddFiles, type Measured } from "../src/mcp/export-odd.js";
import type { Frame, Scene } from "../src/mcp/scenes.js";
import { evBetween, measureDelivered, whiteBetween, type Delivered } from "../src/metrics/index.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "avg-odd-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("measureDelivered", () => {
  const flat = (background: string) => sharp({ create: { width: 1200, height: 800, channels: 3, background } });
  it("reads any format and colour profile as sRGB", async () => {
    const files = [path.join(dir, "a.jpg"), path.join(dir, "b.tif"), path.join(dir, "c.png")] as const;
    await flat("#a08868").jpeg({ quality: 100 }).toFile(files[0]);
    await flat("#a08868").toColourspace("rgb16").tiff().toFile(files[1]);
    await flat("#a08868").withIccProfile("p3").png().toFile(files[2]);
    const [jpg, tif, png] = await Promise.all(files.map(measureDelivered)) as [Delivered, Delivered, Delivered];
    for (const m of [tif, png]) {
      expect(Math.abs(m.L - jpg.L)).toBeLessThan(1);
      expect(Math.abs(m.tint!.b - jpg.tint!.b)).toBeLessThan(1.5);
    }
    expect(jpg.tint!.b).toBeGreaterThan(10);
  });
  it("gives a black and white picture no tint, and counts blown pixels", async () => {
    const file = path.join(dir, "bw.jpg");
    const white = await flat("#ffffff").resize(1200, 200).png().toBuffer();
    await flat("#808080").composite([{ input: white, left: 0, top: 0 }]).greyscale().jpeg().toFile(file);
    const m = await measureDelivered(file);
    expect(m.tint).toBeNull();
    expect(m.blown).toBeCloseTo(25, 0);
  });
});

describe("how far a slider must go", () => {
  it("counts one EV for twice the light", () => {
    expect(evBetween(50, 50)).toBe(0);
    // Y 0.18 is L* 49.5, Y 0.36 is L* 66.5.
    expect(evBetween(49.5, 66.5)).toBeCloseTo(1, 1);
    expect(evBetween(66.5, 49.5)).toBeCloseTo(-1, 1);
  });
  it("tells warm from green", () => {
    const gray = { a: 0, b: 0 };
    const [warm, magenta] = [whiteBetween({ a: 0, b: 10 }, gray), whiteBetween({ a: 10, b: 0 }, gray)];
    expect(warm.mired).toBeGreaterThan(25);
    expect(Math.abs(warm.tint)).toBeLessThan(5);
    expect(magenta.tint).toBeLessThan(-30);
    expect(whiteBetween({ a: 3, b: 5 }, { a: 3, b: 5 })).toEqual({ mired: 0, tint: 0 });
  });
});

const base: Delivered = { L: 50, p5: 10, p50: 50, p95: 90, tint: { a: 1, b: 4 }, blown: 0.1, crushed: 0.2 };
const shoot = (more: Array<Partial<Delivered>>, evs: number[] = []): { scene: Scene; files: Measured[] } => {
  const files = more.map((m, i): Measured => {
    const frame: Frame = { uuid: `U${i}`, filename: `U${i}.NEF`, file: `U${i}`, seconds: i, capture_time: null, rating: 0, flag: 0, look: null, exposure: { shutter_speed: 0.01 / 2 ** (evs[i] ?? 0), aperture: 4, iso: 100, bias: 0 } };
    return { frame, m: { ...base, ...m } };
  });
  return { scene: { frames: files.map((f) => f.frame), starts: "start" }, files };
};
const badges = (s: ReturnType<typeof shoot>) => Object.fromEntries(oddFiles(s.scene, 1, s.files).map((o) => [o.frame.uuid, o.badges]));

describe("oddFiles", () => {
  it("names each way to stand out, with a typical file beside it", () => {
    const s = shoot([{}, { L: 62 }, { L: 40 }, { blown: 4 }, { crushed: 9 }, { tint: { a: 1, b: 12 } }, { tint: { a: 1, b: -3 } }, { tint: { a: -6, b: 4 } }, { tint: { a: 8, b: 4 } }, ...Array.from({ length: 12 }, () => ({}))]);
    expect(badges(s)).toEqual({ U1: ["EXP+"], U2: ["EXP-"], U3: ["CLIP"], U4: ["SHAD"], U5: ["WB-WARM"], U6: ["WB-COOL"], U7: ["WB-GRN"], U8: ["WB-MAG"] });
    expect(oddFiles(s.scene, 1, s.files)[0]!.like.m).toEqual(base);
  });
  it("lets an uneven scene be uneven, and says nothing of a handful", () => {
    expect(badges(shoot([30, 38, 45, 50, 55, 62, 70].map((L) => ({ L }))))).toEqual({});
    expect(badges(shoot([{ L: 90 }, {}, {}, {}]))).toEqual({});
  });
  it("holds a sunset against the photos around each one", () => {
    const L = Array.from({ length: 30 }, (_, i) => 70 - i);
    const evs = L.map((_, i) => -i / 8);
    expect(badges(shoot(L.map((v) => ({ L: v })), evs))).toEqual({});
    L[15] = 80;
    expect(badges(shoot(L.map((v) => ({ L: v })), evs))).toEqual({ U15: ["EXP+"] });
  });
  it("leaves a black and white photo out of the colour check", () => {
    expect(badges(shoot([{ tint: null }, ...Array.from({ length: 6 }, () => ({ tint: { a: 2, b: 20 } }))]))).toEqual({});
  });
});

describe("correction", () => {
  const middle = { L: 50, blown: 0.1, crushed: 0.2, tint: { a: 1, b: 4 } };
  const now = { exposure: 0.2, highlights: -10, shadows: 90, temperature: 5500, tint: 5 };
  it("goes against the difference, from where the sliders are", () => {
    expect(correction({ m: { ...base, L: 62 }, badges: ["EXP+", "CLIP"], middle }, now, true)).toEqual({ settings: { exposure: -0.5 }, not: [] });
    expect(correction({ m: { ...base, blown: 5 }, badges: ["CLIP"], middle }, now, true).settings).toEqual({ highlights: -40 });
    expect(correction({ m: { ...base, crushed: 9 }, badges: ["SHAD"], middle }, now, true).settings).toEqual({ shadows: 100 });
    const warm = correction({ m: { ...base, tint: { a: 1, b: 12 } }, badges: ["WB-WARM"], middle }, now, true).settings;
    expect(warm["temperature"]).toBeLessThan(5000);
    expect(warm["temperature"]).toBeGreaterThan(4300);
    expect(correction({ m: { ...base, tint: { a: 9, b: 4 } }, badges: ["WB-MAG"], middle }, now, true).settings["tint"]).toBeLessThan(-15);
  });
  it("leaves to the user what it cannot estimate", () => {
    expect(correction({ m: { ...base, tint: { a: 1, b: 12 } }, badges: ["WB-WARM"], middle }, { ...now, temperature: 5 }, false)).toEqual({ settings: {}, not: ["white balance"] });
    expect(correction({ m: { ...base, crushed: 9 }, badges: ["SHAD"], middle }, { ...now, shadows: 100 }, true)).toEqual({ settings: {}, not: ["shadows"] });
    expect(correction({ m: { ...base, L: 5 }, badges: ["EXP-"], middle }, now, true).settings).toEqual({ exposure: 2.2 });
  });
});

describe("newestExports", () => {
  const records = path.join(dir, "records");
  const row = (uuid: string, file: string, status: "written" | "overwritten" | "skipped" = "written"): RecordPhoto => ({
    uuid, filename: `${uuid}.NEF`, status: status === "skipped" ? "skipped" : "exported", files: [{ path: file, status, format: "jpg", width: 1, height: 1, bytes: 5 }],
  });
  const put = (hour: number, photos: RecordPhoto[], catalog: string | null = "D:\\A.lrcat", part = 1) =>
    writeExportRecord(records, { run_id: `run-${hour}`, part, created: new Date(Date.UTC(2026, 11, 28, hour)).toISOString(), catalog, folder: "D:\\Out", requested: { format: "jpeg", preset: null }, engine_version: null, photos });
  const all = new Set(["A", "B", "C", "D", "E"]);

  it("has none before the first record", async () => {
    expect(await newestExports(path.join(dir, "none"), all, "D:\\A.lrcat")).toMatchObject({ records: 0, unreadable: 0 });
  });
  it("takes each photo's newest file, unless another photo has it by now", async () => {
    await put(1, [row("A", "D:\\Out\\a.jpg"), row("B", "D:\\Out\\b.jpg"), row("C", "D:\\Out\\c.jpg"), row("D", "D:\\Out\\d.psd")]);
    await put(2, [row("A", "D:\\Web\\a.jpg"), row("B", "D:\\Out\\b.jpg", "skipped"), row("E", "d:\\out\\C.JPG", "overwritten")]);
    await put(3, [row("A", "D:\\Other\\a.jpg")], "D:\\Copy.lrcat");
    writeFileSync(path.join(records, "broken.json"), "{");
    mkdirSync(path.join(records, "sub"), { recursive: true });
    const f = await newestExports(records, all, "d:\\a.LRCAT");
    expect(Object.fromEntries([...f.files].map(([k, v]) => [k, v.path]))).toEqual({ A: "D:\\Web\\a.jpg", B: "D:\\Out\\b.jpg", E: "d:\\out\\C.JPG" });
    expect([[...f.replaced], [...f.other_format], f.records, f.unreadable]).toEqual([["C"], ["D"], 2, 1]);
    await put(4, [row("B", "D:\\Originals\\b.nef")]); // the newest export decides, though it cannot be measured
    const later = await newestExports(records, all, "D:\\A.lrcat");
    expect([later.files.has("B"), later.other_format.has("B")]).toEqual([false, true]);
    expect((await newestExports(records, all, "D:\\A.lrcat", "D:\\Out")).files.get("B")?.path).toBe("D:\\Out\\b.jpg");
    const inOut = await newestExports(records, all, "D:\\A.lrcat", "D:/Out/");
    expect(inOut.files.get("A")?.path).toBe("D:\\Out\\a.jpg");
  });
});
