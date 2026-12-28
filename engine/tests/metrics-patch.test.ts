// The even patch a region's colour is measured on (issue #420): src/metrics/patch.ts and compute.ts `lab`.

import { describe, expect, it } from "vitest";
import { PATCH_MIN_PX, choosePatch, computeMetrics, type RegionBox } from "../src/metrics/index.js";
import { deltaE00 } from "../src/metrics/delta-e.js";
import { rgbToLab } from "../src/metrics/perceptual.js";

type Rgb = readonly [number, number, number];
const W = 320;
const H = 240;
const SKIN: Rgb = [205, 160, 135];
const WHOLE: RegionBox = { x: 0, y: 0, w: 1, h: 1 };
const paint = (at: (x: number, y: number) => Rgb, w = W, h = H): Uint8Array => {
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(at(x, y), (y * w + x) * 3);
  return out;
};
/** A repeatable speckle of up to +-`by` levels. */
const speckle = (c: Rgb, x: number, y: number, by: number): Rgb => {
  const n = ((x * 7919 + y * 104729) % (2 * by + 1)) - by;
  return [c[0] + n, c[1] + n, c[2] + n];
};
const labIn = (data: Uint8Array, box: RegionBox = WHOLE) => {
  const patch = choosePatch(data, W, H, 3, box);
  return { patch, lab: computeMetrics(data, W, H, 3, [{ label: "r", box, patch: patch?.box }]).regions[0]!.lab };
};
const skin = rgbToLab(...SKIN);

describe("choosePatch", () => {
  it("is not moved by hair, a dark edge or a blown highlight in the box, each over half of it", () => {
    const cases: Record<string, (x: number, y: number) => Rgb> = {
      "hair, dark and streaky": (x, y) => (x < W * 0.35 || x > W * 0.75 ? ((x + y) % 5 < 2 ? [20, 14, 10] : [70, 50, 38]) : speckle(SKIN, x, y, 4)),
      "hair, dark and quite even": (x, y) => (y < H * 0.3 || y > H * 0.7 ? [24, 18, 14] : speckle(SKIN, x, y, 4)),
      "a black edge": (x, y) => (x < W * 0.4 ? [0, 0, 0] : speckle(SKIN, x, y, 4)),
      "a blown highlight in the middle": (x, y) => (Math.hypot(x - W / 2, y - H / 2) < 60 ? [255, 255, 250] : speckle(SKIN, x, y, 4)),
    };
    for (const [name, at] of Object.entries(cases)) {
      const { lab, patch } = labIn(paint(at));
      expect(deltaE00(skin, lab).total, name).toBeLessThan(1);
      expect(patch?.clipped_pct, name).toBe(0);
    }
  });

  it("keeps the middle of an even box, and does not take a clean, saturated colour for a clipped one", () => {
    const { patch, lab } = labIn(paint(() => [255, 10, 20]));
    expect(patch).toMatchObject({ spread: 0, clipped_pct: 0 });
    expect(patch!.box.x + patch!.box.w / 2).toBeCloseTo(0.5, 2);
    expect(patch!.box.y + patch!.box.h / 2).toBeCloseTo(0.5, 2);
    expect(lab).toEqual(rgbToLab(255, 10, 20));
  });

  it("stays inside the box, also at the image's edge", () => {
    const box = { x: 0.8, y: 0.7, w: 0.2, h: 0.3 };
    const { patch } = labIn(paint((x, y) => speckle(SKIN, x, y, 3)), box);
    expect(patch!.box.x).toBeGreaterThanOrEqual(0.8);
    expect(patch!.box.x + patch!.box.w).toBeLessThanOrEqual(1);
    expect(patch!.box.y + patch!.box.h).toBeLessThanOrEqual(1);
  });

  it("answers null under 16 px a side, and a patch of 16 px from there", () => {
    const data = paint(() => SKIN);
    const px = (n: number): RegionBox => ({ x: 0, y: 0, w: n / W, h: n / H });
    expect(choosePatch(data, W, H, 3, px(PATCH_MIN_PX - 1))).toBeNull();
    expect(choosePatch(data, W, H, 3, px(PATCH_MIN_PX))!.box).toEqual(px(PATCH_MIN_PX));
  });

  it("without a patch the whole box is measured, as before issue #420", () => {
    const m = computeMetrics(paint((x) => (x < W * 0.6 ? [24, 18, 14] : SKIN)), W, H, 3, [{ label: "r", box: WHOLE }]).regions[0]!;
    expect(m.patch).toBeNull();
    expect(m.lab).toEqual(rgbToLab(24, 18, 14));
  });
});
