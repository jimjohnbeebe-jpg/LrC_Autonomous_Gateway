// GitHub issue #401, the check of exported files: what is measured of a file, which file is odd, what would bring it back,
// and which file is a photo's newest.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { newestExports, writeExportRecord, type RecordPhoto } from "../src/library/index.js";
import { correction, oddFiles, type Measured } from "../src/mcp/export-odd.js";
import type { Frame } from "../src/mcp/scenes.js";
import { alike, evFor, exposed, measureDelivered, shared, type Delivered } from "../src/metrics/index.js";
import { colourOf, whiteOf, xyzOf } from "../src/metrics/light-shift.js";
import { rgbToLab } from "../src/metrics/perceptual.js";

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
      expect(Math.abs(m.white!.warm[2]! - jpg.white!.warm[2]!)).toBeLessThan(5);
    }
    expect(jpg.white!.warm[2]).toBeGreaterThan(30);
  });
  it("knows a layout again in another exposure, and tells two layouts apart", async () => {
    const draw = async (name: string, x: number, gray: number): Promise<Delivered> => {
      const file = path.join(dir, name);
      await flat("#202020").composite([{ input: { create: { width: 400, height: 800, channels: 3, background: { r: gray, g: gray, b: gray } } }, left: x, top: 0 }]).jpeg().toFile(file);
      return measureDelivered(file);
    };
    const [left, brighter, right] = [await draw("l.jpg", 0, 120), await draw("l2.jpg", 0, 200), await draw("r.jpg", 800, 120)];
    expect(alike(left, brighter)).toBeGreaterThan(0.98);
    expect(alike(left, right)).toBe(0);
  });
  it("gives a black and white picture no tint, and counts blown pixels", async () => {
    const file = path.join(dir, "bw.jpg");
    const white = await flat("#ffffff").resize(1200, 200).png().toBuffer();
    await flat("#808080").composite([{ input: white, left: 0, top: 0 }]).greyscale().jpeg().toFile(file);
    const m = await measureDelivered(file);
    expect(m.white).toBeNull();
    expect(m.blown).toBeCloseTo(25, 0);
  });
});

describe("how far a slider must go", () => {
  // Luma levels (p1 p5 p50 p95 p99, 0-255) of six photos, and what +0.5 EV in Lightroom added to them [handle:
  // docs\reports\phase3\P3\p3_check_2026-09-27T14-00-37-507Z.json fixtures[*].session_b.probe].
  const MEASURED: ReadonlyArray<readonly [number[], number[]]> = [
    [[4, 9, 110, 216, 243], [1, 3, 23, 23, 14]], [[0, 2, 23, 110, 120], [1, 2, 12, 27, 28]], [[24, 37, 91, 216, 236], [14, 17, 25, 17, 7]],
    [[64, 71, 125, 178, 210], [20, 21, 29, 22, 14]], [[2, 5, 60, 215, 251], [1, 2, 16, 18, 5]], [[0, 1, 2, 182, 244], [0, 0, 2, 26, 15]],
  ];
  const L = (v: number): number => rgbToLab(v, v, v).L;
  it("moves each lightness as Lightroom did on six photos", () => {
    for (const [was, by] of MEASURED) for (const [i, v] of was.entries()) expect(Math.abs(exposed(L(v), 0.5) - L(Math.min(255, v + by[i]!)))).toBeLessThan(2.5);
  });
  it("brings a picture back by the stops it was moved, a dark one too", () => {
    const tones = Array.from({ length: 20 }, (_, i) => 5 + i * 4);
    const mean = (t: number[]): number => t.reduce((a, b) => a + b, 0) / t.length;
    for (const ev of [-1.5, -1, 1]) {
      const moved = tones.map((t) => exposed(t, ev));
      expect(evFor(moved, mean(tones) - mean(moved), 2)).toBeCloseTo(-ev, 1);
    }
    expect(evFor(tones, 60, 2)).toBeCloseTo(2, 1);
  });
  it("tells warm from green, and one colour from the light", () => {
    const [warm, magenta] = [whiteOf(xyzOf({ L: 60, a: 0, b: 10 })), whiteOf(xyzOf({ L: 60, a: 10, b: 0 }))];
    expect(warm.warm).toBeGreaterThan(25);
    expect(Math.abs(warm.green)).toBeLessThan(5);
    expect(magenta.green).toBeLessThan(-30);
    const there = whiteOf(colourOf({ warm: 42, green: -13 }));
    expect([there.warm, there.green].map((v) => Math.round(v * 1000) / 1000)).toEqual([42, -13]);
    expect(shared([1, 2, 3], [6, 9, 7])).toBe(4);
    expect(shared([1, 2, 3], [1, 2, 90])).toBe(0);
    expect(shared([1, 2, 3], [-6, 0, 2])).toBe(-1);
  });
  it("sees a cast in a colourful picture, where other pixels are the greyest now, and not a new red thing", async () => {
    const colours = ["#8c6a4a", "#7f8790", "#5d7a9c", "#66804e", "#9a8f80", "#787878", "#a07c68", "#4f6480"];
    const draw = async (name: string, change: (c: number[]) => number[], extra = ""): Promise<Delivered> => {
      const bars = colours.map((c, i) => `<rect x="${i * 40}" width="40" height="200" fill="rgb(${change([1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16))).map(Math.round).join()})"/>`);
      const file = path.join(dir, name);
      await sharp(Buffer.from(`<svg width="320" height="200">${bars.join("")}${extra}</svg>`)).png().toFile(file);
      return measureDelivered(file);
    };
    const was = await draw("was.png", (c) => c);
    const warm = await draw("warm.png", ([r, g, b]) => [r! * 1.1, g!, b! * 0.85]);
    const dress = await draw("dress.png", (c) => c, '<rect x="100" width="45" height="200" fill="#a01828"/>');
    expect(shared(was.white!.warm, warm.white!.warm)).toBeGreaterThan(20);
    expect(Math.abs(shared(was.white!.warm, dress.white!.warm))).toBeLessThan(12);
  });
});

const white = (warm = 10, green = 0) => ({ warm: [-20, -10, 0, 10, 20].map((v) => v + warm), green: [-6, -3, 0, 3, 6].map((v) => v + green) });
const tones = Array.from({ length: 20 }, (_, i) => 12 + i * 4);
const base: Delivered = { L: 50, tones, white: white(), blown: 0.1, crushed: 0.2, layout: [] };
const shoot = (more: Array<Partial<Delivered>>, evs: number[] = [], set: Array<number | null> = []): Measured[] =>
  more.map((m, i): Measured => {
    const frame: Frame = { uuid: `U${i}`, filename: `U${i}.NEF`, file: `U${i}`, seconds: i, capture_time: null, rating: 0, flag: 0, look: null, exposure: { shutter_speed: 0.01 / 2 ** (evs[i] ?? 0), aperture: 4, iso: 100, bias: 0 } };
    return { frame, m: { ...base, ...m }, set: set[i] === undefined ? null : { exposure: set[i] ?? null, mired: null, tint: null } };
  });
const badges = (s: ReturnType<typeof shoot>) => Object.fromEntries(oddFiles(1, s).odd.map((o) => [o.frame.uuid, o.badges]));

describe("the white balance of a file that Lightroom exported", () => {
  // Levels of one photo at 4600 K, Tint 12, and of its copies 45 mired warmer and with Tint 42 [handle: docs\reports\phase11\EXPORTS-401.md "Run 3"].
  const plain = { warm: [-37.5, 34.6, 42.4, 52.2, 64.3], green: [-38.7, -19.5, -13.4, -7.9, 3.6] };
  const COPIES = [
    { name: "warmer", badge: "WB-WARM", temperature: 1e6 / (1e6 / 4600 - 45), tint: 12, white: { warm: [6.1, 90.4, 98.4, 108.9, 123.7], green: [-64.6, -40.5, -32.6, -26.6, -2.4] } },
    { name: "more magenta", badge: "WB-MAG", temperature: 4600, tint: 42, white: { warm: [-48.8, 21.6, 31.1, 41.9, 54.4], green: [-82.9, -61.8, -54.6, -48.7, -40.5] } },
  ] as const;
  it.each(COPIES)("goes back to where the sliders were: $name", ({ badge, temperature, tint, white }) => {
    const m = { ...base, white: { warm: [...white.warm], green: [...white.green] } };
    const { settings } = correction({ m, badges: [badge], middle: { L: 50, blown: 0.1, crushed: 0.2, white: plain } }, { temperature, tint }, true);
    expect(Math.abs(1e6 / Number(settings["temperature"]) - 1e6 / 4600)).toBeLessThan(6);
    expect(Math.abs(Number(settings["tint"]) - 12)).toBeLessThan(6);
  });
});

describe("oddFiles", () => {
  it("names each way to stand out, with a typical file beside it", () => {
    const s = shoot([{}, { L: 62 }, { L: 40 }, { blown: 8 }, { crushed: 20 }, { white: white(40) }, { white: white(-20) }, { white: white(10, 25) }, { white: white(10, -25) }, ...Array.from({ length: 12 }, () => ({}))]);
    expect(badges(s)).toEqual({ U1: ["EXP+"], U2: ["EXP-"], U3: ["CLIP"], U4: ["SHAD"], U5: ["WB-WARM"], U6: ["WB-COOL"], U7: ["WB-GRN"], U8: ["WB-MAG"] });
    expect(oddFiles(1, s).odd[0]!.like.m).toEqual(base);
  });
  it("lists blown tones in a photo as bright as the others only when there are far more", () => {
    const rest = Array.from({ length: 8 }, () => ({ blown: 3.5 }));
    expect(badges(shoot([{ blown: 8, L: 55 }, ...rest]))).toEqual({});
    expect(badges(shoot([{ blown: 8, L: 62 }, ...rest]))).toEqual({ U0: ["EXP+", "CLIP"] });
    expect(badges(shoot([{ blown: 12 }, ...rest]))).toEqual({ U0: ["CLIP"] });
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
  it("holds a photo against those like it, not against another kind in the same scene", () => {
    const [face, detail] = [[1, 0, 0, 0], [0, 1, 0, 0]];
    const mixed = (odd = 62): Array<Partial<Delivered>> => Array.from({ length: 24 }, (_, i) => (i % 3 === 0 ? { L: i === 12 ? odd : 62, layout: face } : { L: 30, layout: detail }));
    expect(badges(shoot(mixed()))).toEqual({});
    expect(badges(shoot(mixed(75)))).toEqual({ U12: ["EXP+"] });
    // Nothing like it: not judged by its picture, and said so.
    expect(badges(shoot(Array.from({ length: 12 }, (_, i) => (i === 5 ? { L: 48, layout: face } : { L: 30, layout: detail }))))).toEqual({});
  });
  it("finds an Exposure far from the neighbours', whatever the picture looks like", () => {
    const [n, plain] = [15, Array.from({ length: 15 }, () => ({}))];
    const set = (at: number, v: number | null): Array<number | null> => Array.from({ length: n }, (_, i) => (i === at ? v : i % 4 === 0 ? -0.2 : -0.33));
    const [found] = oddFiles(1, shoot(plain, [], set(7, 0.67))).odd;
    expect(found).toMatchObject({ frame: { uuid: "U7" }, badges: ["EXP+"], exposure_off: { exposure: 0.67, neighbours: -0.33 } });
    expect(correction(found!, { exposure: 0.67 }, true)).toEqual({ settings: { exposure: -0.33 }, not: [] });
    expect(badges(shoot(plain, [], set(0, -1.4)))).toEqual({ U0: ["EXP-"] });
    expect(badges(shoot(plain, [], set(7, null)))).toEqual({});
    // A slider that makes up for the camera, one that was not enough, and a scene edited photo by photo.
    expect(badges(shoot(plain, plain.map((_, i) => (i === 7 ? 1 : 0)), set(7, 0.67)))).toEqual({});
    // Half as much light, made up for and then raised by another 1.
    const [more] = oddFiles(1, shoot(plain, plain.map((_, i) => (i === 7 ? 1 : 0)), set(7, 1.67))).odd;
    expect(correction(more!, { exposure: 1.67 }, true).settings).toEqual({ exposure: 0.67 });
    expect(badges(shoot(plain.map((_, i) => (i === 7 ? { L: 35 } : {})), [], set(7, 0.67)))).toEqual({ U7: ["EXP-"] });
    expect(badges(shoot(plain, [], plain.map((_, i) => (i % 5) * 0.4)))).toEqual({});
  });
  it("counts a file with nothing to compare apart from one checked by its Exposure alone (Greptile, PR #472)", () => {
    const layouts = Array.from({ length: 8 }, (_, i) => ({ layout: Array.from({ length: 8 }, (_, k) => Number(k === i)) }));
    expect(oddFiles(1, shoot(layouts))).toEqual({ odd: [], few_alike: 0, unknown: 8 });
    expect(oddFiles(1, shoot(layouts, [], layouts.map((_, i) => (i === 3 ? null : 0))))).toEqual({ odd: [], few_alike: 7, unknown: 1 });
  });
  it("leaves a black and white photo out of the colour check", () => {
    expect(badges(shoot([{ white: null }, ...Array.from({ length: 6 }, () => ({ white: white(60) }))]))).toEqual({});
  });
});

describe("correction", () => {
  const middle = { L: 50, blown: 0.1, crushed: 0.2, white: white() };
  const now = { exposure: 0.2, highlights: -10, shadows: 90, temperature: 5500, tint: 5 };
  it("goes against the difference, from where the sliders are", () => {
    expect(correction({ m: { ...base, L: 62 }, badges: ["EXP+", "CLIP"], middle }, now, true)).toEqual({ settings: { exposure: -0.5 }, not: [] });
    expect(correction({ m: { ...base, blown: 5 }, badges: ["CLIP"], middle }, now, true).settings).toEqual({ highlights: -40 });
    expect(correction({ m: { ...base, crushed: 9 }, badges: ["SHAD"], middle }, now, true).settings).toEqual({ shadows: 100 });
    const warm = correction({ m: { ...base, white: white(40) }, badges: ["WB-WARM"], middle }, now, true).settings;
    expect(warm["temperature"]).toBeLessThan(5000);
    expect(warm["temperature"]).toBeGreaterThan(4300);
    expect(correction({ m: { ...base, white: white(10, -30) }, badges: ["WB-MAG"], middle }, now, true).settings["tint"]).toBeLessThan(-15);
  });
  it("leaves to the user what it cannot estimate", () => {
    expect(correction({ m: { ...base, white: white(40) }, badges: ["WB-WARM"], middle }, { ...now, temperature: 5 }, false)).toEqual({ settings: {}, not: ["white balance"] });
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
