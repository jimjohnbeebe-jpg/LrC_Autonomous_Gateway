// Issue #363: where a shape goes (params\crop-place.ts placeCrop), and a part of the preview as Lightroom's keys (crop-frame.ts cropInView).

import { describe, expect, it } from "vitest";
import { cropFrame, cropInView, cropSettings, cropView, placeCrop, toPhoto, wholeShape, type SdkSettings, type UprightBox } from "../src/params/index.js";

const SIZE = { width: 6000, height: 4000 };
const inside = (a: UprightBox, b: UprightBox): boolean => a.x >= b.x - 1e-9 && a.y >= b.y - 1e-9 && a.x + a.w <= b.x + b.w + 1e-9 && a.y + a.h <= b.y + b.h + 1e-9;

describe("placeCrop", () => {
  it("is the largest box of the shape, centered without a subject", () => {
    const p = placeCrop(1, 1.5);
    expect(p.subject_cut).toBe(false);
    expect(p.box.w).toBeCloseTo(2 / 3, 9);
    expect(p.box.x).toBeCloseTo(1 / 6, 9);
    expect(p.box).toMatchObject({ y: 0, h: 1 });
    expect(placeCrop(16 / 9, 1.5).box).toMatchObject({ x: 0, w: 1 });
  });

  it("stays centered around a subject that is inside with room, and moves only as far as one at the side needs", () => {
    expect(placeCrop(1, 1.5, { x: 0.4, y: 0.4, w: 0.1, h: 0.1 }).box.x).toBeCloseTo(1 / 6, 9);
    const right = { x: 0.75, y: 0.2, w: 0.15, h: 0.6 };
    const p = placeCrop(1, 1.5, right);
    expect(p.box.x + p.box.w).toBeCloseTo(0.9 + 0.03 * (2 / 3), 9);
    const left = placeCrop(1, 1.5, { x: 0.05, y: 0.2, w: 0.15, h: 0.6 });
    expect(left.box.x).toBeCloseTo(0.05 - 0.03 * (2 / 3), 9);
  });

  it("holds every subject it can, never leaves the picture, and says when one is cut", () => {
    for (const ratio of [0.5, 0.8, 1, 1.5, 16 / 9, 3])
      for (const aspect of [2 / 3, 1, 1.5])
        for (let x = 0; x < 1; x += 0.13)
          for (const w of [0.02, 0.3, 0.66, 1 - x]) {
            const subject = { x, y: 1 - Math.min(1, x + 0.2), w: Math.min(w, 1 - x), h: 0.2 };
            const { box, subject_cut } = placeCrop(ratio, aspect, subject);
            expect(inside(box, { x: 0, y: 0, w: 1, h: 1 })).toBe(true);
            expect((box.w / box.h) * aspect).toBeCloseTo(ratio, 9);
            expect(inside(subject, box)).toBe(!subject_cut);
          }
  });

  it("centers on a subject larger than the shape", () => {
    const p = placeCrop(0.5, 1.5, { x: 0.2, y: 0, w: 0.5, h: 1 });
    expect(p.subject_cut).toBe(true);
    expect(p.box.x + p.box.w / 2).toBeCloseTo(0.45, 9);
  });
});

describe("cropInView", () => {
  const part = { x: 0.3, y: 0.1, w: 0.5, h: 0.6 };
  for (const orientation of ["AB", "BC", "CD", "DA"])
    for (const angle of [0, 7, -12])
      it(`shows that part of the preview (${orientation}, angle ${angle})`, () => {
        const base: SdkSettings = { orientation, ...cropSettings({ box: { x: 0.2, y: 0.15, w: 0.6, h: 0.7 }, angle }, cropFrame({ orientation }, SIZE), SIZE) };
        const was = cropFrame(base, SIZE);
        const is = cropFrame({ ...base, ...cropInView(was, part) }, SIZE);
        for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]] as const) {
          const [a, b] = [toPhoto(is, { x: u, y: v }), toPhoto(was, { x: part.x + u * part.w, y: part.y + v * part.h })];
          expect(a.x).toBeCloseTo(b.x, 9);
          expect(a.y).toBeCloseTo(b.y, 9);
        }
        expect(cropView(is, SIZE).angle).toBe(angle);
      });

  it("refuses a mirrored photo", () => {
    expect(() => cropInView(cropFrame({ orientation: "BA" }, SIZE), part)).toThrow(/mirrored/);
  });
});

describe("wholeShape", () => {
  it("names the widest common shape that keeps the subject whole, with room where it can", () => {
    expect(wholeShape(16 / 9, 2 / 3, { x: 0.35, y: 0.1, w: 0.3, h: 0.45 })).toBe("4:3"); // 7:5 would hold it with no room to spare
    expect(wholeShape(16 / 9, 2 / 3, { x: 0, y: 0, w: 1, h: 1 })).toBe("2:3");
  });
  it("names the tallest one for a shape too tall, and none when nothing holds it", () => {
    expect(wholeShape(9 / 16, 1.5, { x: 0.1, y: 0.3, w: 0.6, h: 0.3 })).toBe("1:1");
    expect(wholeShape(16 / 9, 0.4, { x: 0, y: 0, w: 1, h: 1 })).toBeNull();
  });
});
