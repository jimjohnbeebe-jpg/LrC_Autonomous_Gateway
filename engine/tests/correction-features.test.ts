// Issue #309 group 3: the detectors of lr_suggest_corrections (metrics\correction-features.ts) and the picture hash of
// lr_find_duplicates (metrics\dhash.ts), on drawn scenes.

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { dHash, findCorrections, hashDistance } from "../src/metrics/index.js";

type Shade = (x: number, y: number) => number;
const scene = (shade: Shade, width = 400, height = 300): Promise<Buffer> => {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = Math.max(0, Math.min(255, shade(x, y)));
  return sharp(data, { raw: { width, height, channels: 1 } }).toColourspace("srgb").jpeg({ quality: 95 }).toBuffer();
};
const look = async (shade: Shade, width?: number, height?: number) => findCorrections(await scene(shade, width, height));

describe("findCorrections", () => {
  it("finds two spots, a horizon falling to the right and two leaning verticals", async () => {
    const r = await look((x, y) => {
      if (Math.hypot(x - 160, y - 64) < 5 || Math.hypot(x - 336, y - 216) < 9) return 50;
      if (Math.abs(x - (60 + y / 12)) < 3 || Math.abs(x - (310 - y / 10)) < 3) return 15;
      return y < 120 + 0.05 * x ? 220 : 125;
    });
    const [a, b, ...more] = [...r.dust].sort((p, q) => p.x - q.x);
    expect(more).toEqual([]);
    expect([a!.x, a!.y, b!.x, b!.y].map((v) => Math.round(v * 100))).toEqual([40, 21, 84, 72]);
    expect(a!.confidence).toBeGreaterThan(0.7);
    expect(r.horizon!.degrees).toBeCloseTo(2.86, 1);
    expect(r.horizon!.line.y2).toBeGreaterThan(r.horizon!.line.y1);
    const [left, right] = r.verticals!.lines;
    // Either edge of the 6 px wide walls will do.
    [[left.x1, 0.15], [left.x2, 0.2125], [right.x1, 0.775], [right.x2, 0.7]].forEach(([got, want]) => expect(Math.abs(got! - want!)).toBeLessThan(0.011));
  });

  it("gives a horizon falling to the left a negative angle, in a portrait", async () => {
    const r = await look((x, y) => (y < 150 - 0.1 * x ? 230 : 100), 240, 400);
    expect(r.horizon!.degrees).toBeCloseTo(-5.71, 1);
    expect(r.horizon!.line.y1).toBeCloseTo(0.375, 2);
  });

  it("finds nothing in a flat image, a level horizon, plumb walls, two edges that disagree, or texture", async () => {
    const nothing = { dust: [], horizon: null, verticals: null, pick_two: null, no_verticals: expect.any(Object) };
    let seed = 7;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 120 + 60;
    for (const shade of [() => 114, (_x: number, y: number) => (y < 150 ? 220 : 90), (x: number) => (x < 100 || x > 300 ? 60 : 200), (x: number, y: number) => (y < 60 + x / 10 || y > 235 - x / 10 ? 60 : 220), noise]) {
      expect(await look(shade)).toEqual(nothing);
    }
  });

  it("takes a dark speck on stripes, and a light one on a smooth area, for no dust", async () => {
    const speck = (x: number, y: number) => Math.hypot(x - 200, y - 150) < 5;
    expect((await look((x, y) => (speck(x, y) ? 20 : Math.floor(x / 16) % 2 ? 200 : 120))).dust).toEqual([]);
    expect((await look((x, y) => (speck(x, y) ? 240 : 120))).dust).toEqual([]);
  });

  it("survives an image a few pixels high", async () => {
    expect(await look(() => 100, 400, 3)).toMatchObject({ dust: [], horizon: null, verticals: null });
  });
});

describe("dHash", () => {
  const waves: Shade = (x, y) => 128 + 60 * Math.sin(x / 40) + 50 * Math.cos((x + 2 * y) / 70);
  it("is near for the same picture smaller or brighter, and far for its mirror image", async () => {
    const image = await scene(waves);
    const hash = await dHash(image);
    expect(hashDistance(hash, hash)).toBe(0);
    expect(hashDistance(hash, await dHash(await sharp(image).resize(200).jpeg().toBuffer()))).toBeLessThanOrEqual(3);
    expect(hashDistance(hash, await dHash(await scene((x, y) => waves(x, y) + 12)))).toBeLessThanOrEqual(3);
    expect(hashDistance(hash, await dHash(await sharp(image).flop().jpeg().toBuffer()))).toBeGreaterThan(10);
    expect(hashDistance(0n, (1n << 64n) - 1n)).toBe(64);
  });
});
