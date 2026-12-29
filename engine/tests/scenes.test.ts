// GitHub issue #401: how a shoot is cut into scenes (scenes.ts) and what is said about each (scene-pick.ts), on made-up shoots.

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { lightColor } from "../src/metrics/index.js";
import { driftOf, keyOf, keysOf, oddOnes, rowOf } from "../src/mcp/scene-pick.js";
import { splitScenes, type Frame, type Look, type Scene, type SplitOptions } from "../src/mcp/scenes.js";

const NORMAL: SplitOptions = { gap_minutes: 3, sensitivity: "normal" };
type Part = { n: number; ev?: number | ((i: number) => number) | null; tint?: [number, number] | null; L?: number; every?: number; pause?: number };
/** Frames in order; ev = the scene's brightness, met by the shutter speed at f/4 and ISO 100. `pause`: seconds before the part. */
function shoot(...parts: Part[]): Frame[] {
  const out: Frame[] = [];
  let t = 1000;
  parts.forEach(({ n, ev = 10, tint = [0, 0], L = 50, every = 10, pause = 10 }) => {
    t += pause - every;
    for (let i = 0; i < n; i++) {
      t += every;
      const light = typeof ev === "function" ? ev(i) : ev;
      const wobble = (i % 3) - 1; // every real run is a little uneven
      const look: Look | null = tint === null ? null : { L: L + wobble * 2, tint: { a: tint[0] + wobble * 0.5, b: tint[1] - wobble * 0.5 }, sharpness: 100, clipped: 0 };
      const id = `p${out.length + 1}`;
      out.push({ uuid: id, filename: `${id}.NEF`, file: `D:\\${id}.NEF`, seconds: t, capture_time: null, rating: 0, flag: 0, exposure: light === null ? undefined : { aperture: 4, iso: 100, shutter_speed: 16 / 2 ** (light + wobble * 0.2) }, look });
    }
  });
  return out;
}
const cut = (frames: readonly Frame[], o: Partial<SplitOptions> = {}): Array<[number, string]> => splitScenes(frames, { ...NORMAL, ...o }).map((s) => [s.frames.length, s.starts]);

describe("splitScenes", () => {
  it("keeps one light in one scene, a pause in it included", () => {
    expect(cut(shoot({ n: 40 }))).toEqual([[40, "start"]]);
    expect(cut(shoot({ n: 20 }, { n: 20, pause: 900 }))).toEqual([[40, "start"]]);
  });
  it("starts a scene after an hour, whatever the light", () => {
    expect(cut(shoot({ n: 10 }, { n: 10, pause: 3700 }))).toEqual([[10, "start"], [10, "pause"]]);
    expect(cut(shoot({ n: 10 }, { n: 10, pause: 4200 }), { gap_minutes: 90 })).toEqual([[10, "start"], [10, "pause"]]);
    expect(cut(shoot({ n: 10 }, { n: 2, pause: 4200 }), { gap_minutes: 90 })).toEqual([[10, "start"], [2, "pause"]]);
  });
  it("starts one after a short pause when the light is another", () => {
    expect(cut(shoot({ n: 10, ev: 14 }, { n: 10, ev: 12.9, pause: 300 }))).toEqual([[10, "start"], [10, "pause"]]);
  });
  it("cuts a step of the light where it is, without a pause", () => {
    expect(cut(shoot({ n: 17, ev: 14 }, { n: 23, ev: 7 }))).toEqual([[17, "start"], [23, "light"]]);
    expect(cut(shoot({ n: 6, ev: 14 }, { n: 4, ev: 7 }, { n: 9, ev: 14 }))).toEqual([[6, "start"], [4, "light"], [9, "light"]]);
  });
  it("cuts by the colour of the greys when the exposure stays", () => {
    expect(cut(shoot({ n: 12, tint: [2, 4] }, { n: 12, tint: [6, 28] }))).toEqual([[12, "start"], [12, "color"]]);
  });
  it("cuts by the picture's lightness when the exposure was set by hand", () => {
    expect(cut(shoot({ n: 12, L: 60 }, { n: 12, L: 25 }))).toEqual([[12, "start"], [12, "light"]]);
  });
  it("is not split by a slow sunset nor by one odd frame", () => {
    expect(cut(shoot({ n: 60, ev: (i) => 14 - i * 0.12 }))).toEqual([[60, "start"]]);
    expect(cut(shoot({ n: 15 }, { n: 1, ev: 3, tint: [20, 40] }, { n: 15 }))).toEqual([[31, "start"]]);
  });
  it("joins a frame or two after a pause to the light they are most like", () => {
    expect(cut(shoot({ n: 10, ev: 14 }, { n: 2, ev: 12.9, pause: 300 }, { n: 10, ev: 12.8, pause: 300 }))).toEqual([[10, "start"], [12, "pause"]]);
  });
  it("leaves a single frame alone when nothing is like it", () => {
    expect(cut(shoot({ n: 10, ev: 14 }, { n: 1, ev: 4, pause: 300 }, { n: 10, ev: 14, pause: 300 }))).toEqual([[10, "start"], [1, "pause"], [10, "pause"]]);
  });
  it("cuts more or less as asked, and works without previews or without exposures", () => {
    const step = shoot({ n: 12, ev: 14 }, { n: 12, ev: 12.5 });
    expect([cut(step).length, cut(step, { sensitivity: "many" }).length]).toEqual([1, 2]);
    const three = shoot({ n: 12, ev: 14 }, { n: 12, ev: 11.5 });
    expect([cut(three).length, cut(three, { sensitivity: "few" }).length]).toEqual([2, 1]);
    expect(cut(shoot({ n: 10, ev: 14, tint: null }, { n: 10, ev: 7, tint: null })).length).toBe(2);
    expect(cut(shoot({ n: 10, ev: null, tint: [0, 0] }, { n: 10, ev: null, tint: [5, 30] })).length).toBe(2);
    expect(cut(shoot({ n: 10, ev: null, tint: null }, { n: 10, ev: null, tint: null, pause: 200 })).length).toBe(2);
  });
  it("keeps virtual copies with their photo, whatever they look like, and every photo once", () => {
    const frames = shoot({ n: 10, ev: 14 }, { n: 10, ev: 7 });
    const copy: Frame = { ...(frames[3] as Frame), uuid: "copy", copy_name: "BW", look: { L: 5, tint: { a: 40, b: 40 }, sharpness: 1, clipped: 90 } };
    const scenes = splitScenes([copy, ...frames].reverse(), NORMAL);
    expect(scenes.map((s) => s.frames.length)).toEqual([11, 10]);
    expect(new Set(scenes.flatMap((s) => s.frames.map((f) => f.uuid))).size).toBe(21);
  });
  it("does not take the greys of a sunset's bracket frames for another light", () => {
    // Made up: nearly white +3 EV frames, metered ones, and nearly black -3 EV ones whose greys come out red.
    const kinds = [{ bias: 3, L: 90, a: 0 }, { bias: 3, L: 88, a: 0 }, { bias: 3, L: 89, a: 1 }, { bias: 0, L: 60, a: 15 }, { bias: -3, L: 20, a: 20 }, { bias: -3, L: 15, a: 22 }, { bias: -3, L: 13, a: 19 }, { bias: 0, L: 65, a: 15 }, { bias: -3, L: 18, a: 9 }, { bias: -3, L: 19, a: 8 }, { bias: -3, L: 17, a: 5 }, { bias: -3, L: 14, a: 2 }];
    const f = shoot({ n: kinds.length });
    f.forEach((x, i) => {
      const k = kinds[i]!;
      x.seconds = i * 100;
      x.exposure = { shutter_speed: 0.8 * 2 ** k.bias, aperture: 8, iso: 64, bias: k.bias };
      x.look = { ...x.look!, L: k.L, tint: { a: k.a, b: 0 } };
    });
    expect(splitScenes(f, { gap_minutes: 3, sensitivity: "normal" })).toHaveLength(1);
    // The three frames of one bracket are one moment, whose metered frame speaks for it.
    const g = shoot({ n: 30 });
    g.forEach((x, i) => {
      const bias = [-3, 0, 3][i % 3]!;
      x.seconds = Math.floor(i / 3) * 60 + (i % 3);
      x.exposure = { shutter_speed: 0.01 * 2 ** bias, aperture: 8, iso: 64, bias };
      x.look = { ...x.look!, L: 50 + 13 * bias, tint: { a: -4 * bias, b: 0 } };
    });
    expect(splitScenes(g, { gap_minutes: 3, sensitivity: "many" })).toHaveLength(1);
    expect(keyOf({ frames: g, starts: "start" }).frame.exposure?.bias).toBe(0);
  });
  it("leaves what the user picked as one scene uncut, in the order taken", () => {
    const f = shoot({ n: 4, ev: 12 }, { n: 5, ev: 5 });
    f[8]!.seconds = 90_000;
    const cut = splitScenes([...f].reverse(), { gap_minutes: 3, sensitivity: "normal", one_scene: true });
    expect(cut.map((s) => s.frames.map((x) => x.uuid))).toEqual([f.map((x) => x.uuid)]);
  });
  it("cuts 5,000 photos in under 3 s", () => {
    const t0 = performance.now();
    expect(splitScenes(shoot(...Array.from({ length: 50 }, (_, i) => ({ n: 100, ev: i % 2 === 0 ? 14 : 7 }))), NORMAL)).toHaveLength(50);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

const sceneOf = (frames: Frame[]): Scene => ({ frames, starts: "start" });
describe("what is said of a scene", () => {
  it("names the two ends of a drifting light", () => {
    const d = driftOf(sceneOf(shoot({ n: 30, ev: (i) => 12 - i * 0.1 })));
    expect(d).toMatchObject({ first: { uuid: "p1" }, last: { uuid: "p30" } });
    expect(d!.ev).toBeLessThan(-1.5);
    expect(driftOf(sceneOf(shoot({ n: 30 })))).toBeNull();
    expect(driftOf(sceneOf(shoot({ n: 10, ev: 10 }, { n: 10, ev: 14 }, { n: 10, ev: 11.5 })))).toBeNull(); // up and down again
  });
  it("takes the user's flagged photo as the key, then a starred one, never a rejected one", () => {
    const f = shoot({ n: 9 });
    expect(keyOf(sceneOf(f)).because).toBe("typical");
    f[2]!.rating = 3;
    f[4]!.rating = 5;
    expect(keyOf(sceneOf(f))).toMatchObject({ because: "starred", frame: { uuid: "p5" } });
    f[7]!.flag = 1;
    expect(keyOf(sceneOf(f))).toMatchObject({ because: "flagged", frame: { uuid: "p8" } });
    const g = shoot({ n: 3 });
    g[1]!.flag = -1;
    expect(keyOf(sceneOf(g)).frame.uuid).not.toBe("p2");
  });
  it("picks a sharp, unclipped, typical photo otherwise", () => {
    const f = shoot({ n: 9 });
    f.forEach((x, i) => (x.look = { ...x.look!, sharpness: i === 4 ? 100 : 30 }));
    expect(keyOf(sceneOf(f)).frame.uuid).toBe("p5");
    f[4]!.look = { ...f[4]!.look!, clipped: 40 };
    expect(keyOf(sceneOf(f)).frame.uuid).not.toBe("p5");
  });
  it("passes over a blurred photo, the most typical one too", () => {
    const f = shoot({ n: 9 });
    const typical = keyOf(sceneOf(f)).frame;
    typical.look = { ...typical.look!, sharpness: 40 };
    expect(keyOf(sceneOf(f)).frame.uuid).not.toBe(typical.uuid);
    f.forEach((x) => (x.look = null));
    expect(keyOf(sceneOf(f)).because).toBe("typical");
  });
  it("names a key photo for each kind of picture in a scene, unless the user marked one", () => {
    const kinds = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const f = shoot({ n: 16 });
    // Six portraits, seven details, three single ones that are like nothing else.
    f.forEach((x, i) => (x.look = { ...x.look!, layout: i < 6 ? kinds[0] : i < 13 ? kinds[1] : i === 13 ? kinds[2] : [0, 0, 0] }));
    const keys = keysOf(sceneOf(f));
    expect(keys.map((k) => [k.group, k.because])).toEqual([[7, "typical"], [6, "typical"]]);
    expect(f.indexOf(keys[0]!.frame)).toBeGreaterThanOrEqual(6);
    expect(f.indexOf(keys[1]!.frame)).toBeLessThan(6);
    const row = rowOf(sceneOf(f), [f[7]!, f[8]!], 6);
    expect([row.length, row.includes(f[7]!), row.includes(f[8]!), row[0], row.at(-1)]).toEqual([6, true, true, f[0], f[15]]);
    f[2]!.flag = 1;
    expect(keysOf(sceneOf(f)).map((k) => k.frame.uuid)).toEqual(["p3"]);
    expect(keysOf(sceneOf(shoot({ n: 9 })))).toHaveLength(1);
  });
  it("says how a photo is unlike the rest", () => {
    const f = shoot({ n: 12 }, { n: 1, L: 15 }, { n: 1, tint: [0, 30] });
    expect(oddOnes(sceneOf(f)).map((o) => [o.frame.uuid, o.looks])).toEqual([["p13", ["darker"]], ["p14", ["warmer"]]]);
  });
  it("shows the first, the last and the key photo in the row", () => {
    const f = shoot({ n: 40 });
    const row = rowOf(sceneOf(f), [f[5] as Frame], 6).map((x) => x.uuid);
    expect(row).toHaveLength(6);
    expect([row[0], row.at(-1), row.includes("p6"), new Set(row).size]).toEqual(["p1", "p40", true, 6]);
    expect(rowOf(sceneOf(f.slice(0, 3)), [f[1] as Frame], 6)).toHaveLength(3);
  });
});

describe("lightColor", () => {
  const jpeg = (base: string, spot: string): Promise<Buffer> =>
    sharp({ create: { width: 300, height: 200, channels: 3, background: base } }).composite([{ input: { create: { width: 120, height: 200, channels: 3, background: spot } }, left: 0, top: 0 }]).jpeg({ quality: 95 }).toBuffer();
  it("reads the light from the greys, not from a red dress", async () => {
    const [plain, dress, lamps] = await Promise.all([jpeg("#808080", "#808080"), jpeg("#808080", "#c01020"), jpeg("#a08050", "#c01020")].map(async (p) => lightColor(await p)));
    expect(Math.hypot(plain!.tint!.a - dress!.tint!.a, plain!.tint!.b - dress!.tint!.b)).toBeLessThan(2);
    expect(lamps!.tint!.b).toBeGreaterThan(20);
    expect((await lightColor(await jpeg("#000000", "#050505"))).tint).toBeNull();
  });
});
