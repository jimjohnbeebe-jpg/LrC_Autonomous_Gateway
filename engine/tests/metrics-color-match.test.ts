// lr_match_color's search (src/metrics/color-match.ts, issue #427) against made-up models of what a shift does to a color:
// none is Lightroom's, and the search is told nothing about them.

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { ColorSearch, changedElsewhere, swatchSource, type Lab, type Shifts } from "../src/metrics/index.js";
import { rgbToLab } from "../src/metrics/perceptual.js";

type Model = (start: Lab, s: Shifts) => Lab;
const lch = (c: Lab) => ({ L: c.L, C: Math.hypot(c.a, c.b), h: Math.atan2(c.b, c.a) });
const lab = (L: number, C: number, h: number): Lab => ({ L, a: C * Math.cos(h), b: C * Math.sin(h) });
/** `turn`: degrees per full hue shift; `sat`, `lum`: how strongly the others work; saturation darkens a little, as real controls mix. */
const model = (turn: number, sat: number, lum: number): Model => (start, [h, s, l]) => {
  const c = lch(start);
  return lab(c.L + lum * Math.tanh(l * 1.2) - 5 * s, Math.max(0, c.C * (1 + sat * s)), c.h + (turn * h * Math.PI) / 180);
};

function search(target: Lab, start: Lab, m: Model, tries: number, lightness = true): ColorSearch {
  const s = new ColorSearch(target, start, lightness);
  for (let i = 0; i < tries; i++) {
    const shifts = s.next();
    if (!shifts || s.best.difference <= 2) break;
    s.measured(shifts, m(start, shifts));
  }
  return s;
}

describe("the color search (issue #427)", () => {
  const colors: Array<[string, Lab, Lab]> = [
    ["a red dress in warm light", rgbToLab(170, 30, 40), rgbToLab(190, 60, 40)],
    ["a blue wall in shade", rgbToLab(60, 90, 160), rgbToLab(50, 95, 130)],
    ["skin", rgbToLab(205, 160, 135), rgbToLab(200, 165, 150)],
    ["a green jacket", rgbToLab(60, 120, 60), rgbToLab(85, 125, 50)],
  ];
  const models: Array<[string, Model]> = [["weak", model(20, 0.6, 14)], ["as guessed", model(45, 1, 30)], ["strong", model(90, 1.8, 50)]];
  for (const [what, target, start] of colors) {
    it.each(models)(`${what}: within 2 or much closer in 5 tries, controls %s`, (_name, m) => {
      const s = search(target, start, m, 5);
      const from = new ColorSearch(target, start, true).best.difference;
      expect(s.best.difference).toBeLessThan(Math.max(2.01, from * 0.4));
      expect(s.best.shifts.every((x) => Math.abs(x) <= 1)).toBe(true);
    });
  }

  it("leaves lightness alone when told to, and does not count it", () => {
    const s = search(rgbToLab(170, 30, 40), rgbToLab(120, 40, 25), model(45, 1, 30), 5, false);
    expect(s.best.shifts[2]).toBe(0);
    expect(s.best.difference).toBeLessThan(2.01);
  });

  it("keeps the start as the best when the shifts do nothing", () => {
    const start = rgbToLab(190, 60, 40);
    const s = search(rgbToLab(170, 30, 40), start, () => start, 3);
    expect(s.stalled).toBeGreaterThanOrEqual(2);
    expect(s.best.shifts).toEqual([0, 0, 0]);
  });
});

it("gives a swatch the hue, saturation and value of the color", () => {
  const [red, green, blue, gray] = [rgbToLab(200, 40, 40), rgbToLab(40, 160, 40), rgbToLab(40, 40, 200), rgbToLab(119, 119, 119)].map(swatchSource) as [ReturnType<typeof swatchSource>, ReturnType<typeof swatchSource>, ReturnType<typeof swatchSource>, ReturnType<typeof swatchSource>];
  expect(Math.min(red.src_hue, 6 - red.src_hue)).toBeLessThan(0.7);
  expect(Math.abs(green.src_hue - 2)).toBeLessThan(0.7);
  expect(Math.abs(blue.src_hue - 4)).toBeLessThan(0.7);
  expect(gray.src_sat).toBeLessThan(0.02);
  expect(gray.src_lum).toBeCloseTo(0.184, 2);
});

it("counts what changed outside the box only", async () => {
  const picture = (inside: string, outside: string) =>
    sharp({ create: { width: 400, height: 400, channels: 3, background: outside } }).composite([{ input: { create: { width: 200, height: 400, channels: 3, background: inside } }, left: 0, top: 0 }]).jpeg({ quality: 95 }).toBuffer();
  const left = { x: 0, y: 0, w: 0.52, h: 1 };
  const before = await picture("#a02020", "#808080");
  expect(await changedElsewhere(before, await picture("#20a020", "#808080"), left)).toBeLessThan(3);
  expect(await changedElsewhere(before, await picture("#a02020", "#a0a0a0"), left)).toBeGreaterThan(95);
});
