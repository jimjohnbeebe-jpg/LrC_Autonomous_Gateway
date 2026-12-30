// Issue #364: the leaning verticals of buildings (metrics\leaning-lines.ts) on drawn towers.

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { findCorrections, type Line } from "../src/metrics/index.js";
import { CLUTTER, clutter } from "./helpers/clutter.js";
import { ownLeans, towers, type Scene, type Shade, type Tower } from "./helpers/towers.js";

const jpeg = (shade: Shade, width: number, height: number, long = Math.max(width, height), quality = 88): Promise<Buffer> => {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = Math.max(0, Math.min(255, shade(x, y)));
  return sharp(data, { raw: { width, height, channels: 1 } }).toColourspace("srgb").resize(long, long, { fit: "inside" }).jpeg({ quality }).toBuffer();
};
const look = async (shade: Shade, { width, height }: { width: number; height: number }) => findCorrections(await jpeg(shade, width, height));

const PORTRAIT: Scene = { width: 800, height: 1200, lean: 0, converge: -0.7 };
const LANDSCAPE: Scene = { width: 1200, height: 800, lean: 0.03, converge: -0.5 };
/** Three towers: the outer ones run out of the picture, the middle one has its roof in it. */
const THREE: Tower[] = [
  { from: -0.75, to: -0.2, top: 0, wall: 120, window: 60 },
  { from: -0.12, to: 0.14, top: 0.25, wall: 150, window: 80 },
  { from: 0.24, to: 0.8, top: 0.1, wall: 95, window: 140 },
];
/** As on Jim's photo: the slats' steps are stronger than the towers' own edges, and there are ten times as many of them. */
const slats = (period: number): Tower[] => THREE.map((t, i) => ({ ...t, wall: 150 - 25 * i, louvres: { period, fall: [0.5, -0.35, 0.6][i]!, depth: 150 } }));
/** How far a guide's slope is from the true one where it runs, in degrees. */
const off = (l: { x1: number; y1: number; x2: number; y2: number }, s: Scene): number => {
  const slope = (l.x2 - l.x1) / (l.y2 - l.y1);
  const [x, y] = [(l.x1 + l.x2) / 2 - 0.5, (l.y1 + l.y2) / 2 - 0.5];
  const truth = s.lean + (s.converge * (x - s.lean * y)) / (1 + s.converge * y);
  const degrees = (v: number): number => (Math.atan((v * s.width) / s.height) * 180) / Math.PI;
  return Math.abs(degrees(slope) - degrees(truth));
};

describe("leaning verticals", () => {
  it.each([
    ["three towers cut by the frame", PORTRAIT, THREE, {}],
    ["the same, landscape and turned a little", LANDSCAPE, THREE, {}],
    ["leaning outward, as seen from above", { ...PORTRAIT, converge: 0.5 }, THREE, {}],
    ["strong grain and many narrow windows", PORTRAIT, THREE, { grain: 50, columns: 16, floors: 60 }],
    ["low contrast, as in haze", PORTRAIT, THREE.map((t) => ({ ...t, wall: 175, window: 160 })), {}],
    ["low buildings, sky over half the picture", LANDSCAPE, THREE.map((t) => ({ ...t, top: 0.55, foot: 0.95 })), {}],
    ["walls of slats, finer than the walls differ from the sky", LANDSCAPE, slats(6), {}],
    ["the same, coarser slats", LANDSCAPE, slats(11), {}],
    ["the same, slats like stairs", LANDSCAPE, slats(20), {}],
    ["leaning by 25 degrees at the edges", { ...PORTRAIT, converge: -1.2 }, THREE, {}],
  ] as Array<[string, Scene, Tower[], object]>)("%s", async (_name, s, all, options) => {
    const { verticals, pick_two, no_verticals } = await look(towers(s, all, options), s);
    expect(no_verticals).toBeNull();
    // Seen from so far below, a crooked building looks the same: every line is right, and a person picks.
    if (Math.abs(s.converge) > 0.8) expect(pick_two).toMatchObject({ why: "steep" });
    const lines = verticals?.lines ?? (pick_two?.why === "steep" ? pick_two.lines : []);
    expect(lines.length).toBeGreaterThan(1);
    const middle = (l: Line): number => (l.x1 + l.x2) / 2;
    expect(middle(lines.at(-1)!) - middle(lines[0]!)).toBeGreaterThan(0.18);
    // A line that is offered is as it was seen, a guide has the lean of the whole building.
    for (const l of lines) expect(off(l, s)).toBeLessThan(verticals ? 0.6 : 1.5);
  });

  // Jim's towers, by eye: the left one nearly plumb, the middle one by 6 and 3 degrees, the right one plumb.
  const LEANS = [-0.02, -0.09, 0.01];
  it("offers single lines of each building when they lean differently, whatever the size and quality", async () => {
    const shade = ownLeans(LANDSCAPE, THREE, LEANS);
    for (const [long, quality] of [[1024, 80], [1200, 95], [1600, 88], [2048, 80]] as const) {
      const { verticals, pick_two } = await findCorrections(await jpeg(shade, 1200, 800, long, quality));
      expect(verticals).toBeNull();
      expect(pick_two).toMatchObject({ why: "buildings" });
      expect(pick_two!.lines.length).toBeLessThanOrEqual(8);
      const lean = (l: Line): number => ((l.x2 - l.x1) * 1200) / ((l.y2 - l.y1) * 800);
      // Every line leans as the tower it is on, and each tower that has two walls in the picture has two.
      const on = pick_two!.lines.map((l) => LEANS.findIndex((m) => Math.abs(lean(l) - m) < 0.012));
      expect(on).not.toContain(-1);
      for (const i of [0, 1, 2]) expect(on.filter((n) => n === i).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("finds the same building at every size and quality", async () => {
    const shade = towers(LANDSCAPE, slats(11));
    for (const long of [1024, 1600, 2560]) for (const quality of [80, 95]) {
      const { verticals } = await findCorrections(await jpeg(shade, 1200, 800, long, quality));
      expect(verticals).not.toBeNull();
      for (const l of verticals!.lines) expect(off(l, LANDSCAPE)).toBeLessThan(0.6);
    }
  });

  it("says that plumb towers are straight", async () => {
    const s = { ...PORTRAIT, converge: 0 };
    expect(await look(towers(s, THREE), s)).toMatchObject({ verticals: null, no_verticals: { why: "straight" } });
  });

  it("takes trunks that lean each their own way for no building", async () => {
    const trunks = [[0.08, 0.09], [0.2, -0.12], [0.33, 0.03], [0.45, 0.2], [0.58, -0.07], [0.7, 0.14], [0.82, -0.2], [0.93, 0.05]] as const;
    const { verticals, pick_two } = await look((x, y) => (trunks.some(([c, m], i) => y > 100 + 60 * (i % 3) && y < 420 + 50 * (i % 4) && Math.abs(x - 1200 * c - m * (y - 400)) < 9) ? 60 : 180), { width: 1200, height: 800 });
    expect(verticals).toBeNull();
    expect(pick_two!.why).toBe("chance");
  });

  // LINES_SEEDS=100 for the figures in docs\reports\phase11\CROP-UPRIGHT-363.md "The test session".
  it("is never sure of a building in drawn leaves, trunks, people and patterns", async () => {
    const seeds = Number(process.env["LINES_SEEDS"] ?? 4);
    const size = { width: 768, height: 512 };
    const found: string[] = [];
    for (const kind of CLUTTER) for (let seed = 1; seed <= seeds; seed++) {
      const { verticals } = await look(clutter(kind, seed, size), size);
      if (verticals) found.push(`${kind} ${seed}`);
    }
    if (seeds > 4) console.info(`${found.length} of ${CLUTTER.length * seeds}: ${found.join(", ")}`);
    expect(found).toEqual([]);
  }, 600_000);

  it("finds towers behind trees that fill the lower quarter", async () => {
    const trees = clutter("branches", 3, LANDSCAPE);
    const front = towers(LANDSCAPE, THREE);
    const { verticals, pick_two } = await look((x, y) => (y > 600 + 40 * Math.sin(x / 60) ? trees : front)(x, y), LANDSCAPE);
    // Branches lean another way, so it is not sure; the lines above them are the towers'.
    expect(verticals).toBeNull();
    const above = pick_two!.lines.filter((l) => l.y1 < 0.5);
    expect(above.length).toBeGreaterThanOrEqual(4);
    for (const l of above) expect(off(l, LANDSCAPE)).toBeLessThan(1);
  });

  it("says when only one tower stands in the picture's side, and when there are no lines", async () => {
    expect((await look(towers(PORTRAIT, [{ from: 0.3, to: 0.38, top: 0.1, wall: 120, window: 60 }]), PORTRAIT)).no_verticals!.why).toBe("one_side");
    expect((await look(() => 120, PORTRAIT)).no_verticals).toEqual({ why: "no_lines", pieces: 0, agree: 0, longest: 0 });
  });
});
