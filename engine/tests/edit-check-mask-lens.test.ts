// How `npm run edit:check -- mask-lens` measures a mask's picture (src/devtools/edit-check-mask-lens.ts), on drawn ones.

import { expect, it } from "vitest";
import { centerNear, halfway, type Matte } from "../src/devtools/edit-check-mask-lens.js";

const drawn = (width: number, height: number, v: (x: number, y: number) => number): Matte => ({ width, height, data: Uint8Array.from({ length: width * height }, (_, i) => Math.round(255 * Math.min(1, Math.max(0, v((i % width) + 0.5, Math.floor(i / width) + 0.5))))) });

it("finds the middle of a dab that landed beside its place, and none where nothing is painted", () => {
  const m = drawn(1000, 600, (x, y) => (Math.hypot(x - 810, y - 90) < 15 ? 1 : 0));
  const got = centerNear(m, { x: 0.8, y: 0.17 });
  expect(got?.x).toBeCloseTo(0.81, 3);
  expect(got?.y).toBeCloseTo(0.15, 3);
  expect(centerNear(m, { x: 0.2, y: 0.5 })).toBeNull();
});

it("finds the half strength of a ramp in a column", () => {
  expect(halfway(drawn(100, 1000, (_x, y) => (y - 40) / 120), 0.5)).toBeCloseTo(0.1, 2);
  expect(halfway(drawn(10, 10, () => 0), 0.5)).toBeNull();
});
