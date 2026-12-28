// CIEDE2000 and each region's median Lab (src/metrics/delta-e.ts, perceptual.ts rgbToLab, delta.ts; issue #396).
// The 34 pairs are Sharma, Wu and Dalal's published test data, downloaded unchanged (line ends aside) on 2026-12-27 from
// https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/dataNprograms/ciede2000testdata.txt, for "The CIEDE2000
// Color-Difference Formula: Implementation Notes, Supplementary Test Data, and Mathematical Observations", Color
// Research and Application 30 (1), 21-30, February 2005. Columns: L* a* b* of a reference, of a sample, and dE00.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { metricsDeltaSchema, metricsSummarySchema } from "../src/log/index.js";
import { deltaE00 } from "../src/metrics/delta-e.js";
import { computeMetrics, deltaMetrics, summarize } from "../src/metrics/index.js";
import { rgbToLab } from "../src/metrics/perceptual.js";

const PAIRS = readFileSync(new URL("./fixtures/ciede2000testdata.txt", import.meta.url), "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => line.trim().split(/\s+/).map(Number) as [number, number, number, number, number, number, number]);

describe("CIEDE2000", () => {
  it("has all 34 published pairs", () => {
    expect(PAIRS).toHaveLength(34);
    expect(PAIRS.flat().every(Number.isFinite)).toBe(true);
  });

  it.each(PAIRS)("pair (%f %f %f) (%f %f %f) is %f, both ways round", (L1, a1, b1, L2, a2, b2, expected) => {
    const one = { L: L1, a: a1, b: b1 };
    const two = { L: L2, a: a2, b: b2 };
    const d = deltaE00(one, two);
    expect(d.total).toBe(expected);
    expect(deltaE00(two, one)).toEqual(d);
    // `color` leaves out the lightness term only: the same colours at one lightness give it as their total.
    expect(d.color).toBe(deltaE00(one, { ...two, L: L1 }).total);
    expect(d.color).toBeLessThanOrEqual(d.total);
  });

  it("gives 0 for one colour, and a lightness change no colour difference", () => {
    expect(deltaE00({ L: 50, a: 10, b: 20 }, { L: 50, a: 10, b: 20 })).toEqual({ total: 0, color: 0 });
    const d = deltaE00({ L: 50, a: 10, b: 20 }, { L: 60, a: 10, b: 20 });
    expect(d.total).toBeGreaterThan(5);
    expect(d.color).toBe(0);
  });

  it("a plain +0.3 EV on a skin patch moves the total much more than the color", () => {
    const brighter = (v: number): number => {
      const c = v / 255;
      const lin = (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 2 ** 0.3;
      return Math.round(255 * (1.055 * lin ** (1 / 2.4) - 0.055));
    };
    const d = deltaE00(rgbToLab(200, 150, 125), rgbToLab(brighter(200), brighter(150), brighter(125)));
    expect(d.total).toBeGreaterThan(3);
    expect(d.color).toBeLessThan(1.5);
  });
});

describe("a region's median colour", () => {
  const box = { x: 0, y: 0, w: 1, h: 1 };
  const region = (...px: number[][]) => computeMetrics(Uint8Array.from(px.flat()), px.length, 1, 3, [{ label: "r", box }]);

  it("reads sRGB red, white and grey as their L*a*b*", () => {
    const red = rgbToLab(255, 0, 0);
    expect(red.L).toBeCloseTo(53.24, 1);
    expect(red.a).toBeCloseTo(80.09, 1);
    expect(red.b).toBeCloseTo(67.2, 1);
    expect(rgbToLab(255, 255, 255)).toEqual({ L: 100, a: 0, b: 0 });
    expect(rgbToLab(0, 0, 0)).toEqual({ L: 0, a: 0, b: 0 });
  });

  it("is the median, so a few stray pixels do not move it", () => {
    const skin = [200, 150, 125];
    const m = region(skin, skin, skin, [255, 255, 255], [0, 0, 0]);
    expect(m.regions[0]?.lab).toEqual(rgbToLab(200, 150, 125));
  });

  it("is compared with the pass before, and with the baseline when there is one", () => {
    const [first, second, third] = [region([200, 150, 125]), region([200, 160, 125]), region([200, 170, 125])];
    const lab = (m: typeof first) => m.regions[0]!.lab;
    expect(deltaMetrics(second, third).regions[0]?.delta_e_00).toEqual({ pass: deltaE00(lab(second), lab(third)) });
    const d = deltaMetrics(second, third, new Map([["r", lab(first)]]));
    expect(d.regions[0]?.delta_e_00).toEqual({ pass: deltaE00(lab(second), lab(third)), baseline: deltaE00(lab(first), lab(third)) });
    expect(d.regions[0]?.delta_e_00.baseline?.color).toBeGreaterThan(d.regions[0]?.delta_e_00.pass.color ?? Infinity);
  });

  it("fits the log's schemas, which also read regions written before it", () => {
    const m = summarize(region([200, 150, 125]));
    const d = deltaMetrics(m, m);
    expect(metricsSummarySchema.parse(m)).toEqual(m);
    expect(metricsDeltaSchema.parse(d)).toEqual(d);
    const oldM = { ...m, regions: m.regions.map(({ lab: _lab, ...r }) => r) };
    const oldD = { ...d, regions: d.regions.map(({ delta_e_00: _d, ...r }) => r) };
    expect(metricsSummarySchema.parse(oldM)).toEqual(oldM);
    expect(metricsDeltaSchema.parse(oldD)).toEqual(oldD);
  });
});
