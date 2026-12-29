// Drawn pictures without a building, for the search for leaning verticals (issue #364): what it must not take for walls.

import type { Shade } from "./towers.js";

export const CLUTTER = ["foliage", "grass", "trunks", "branches", "blobs", "people", "stripes", "blocks"] as const;
export type Clutter = (typeof CLUTTER)[number];
type Size = { width: number; height: number };

export const random = (seed: number): (() => number) => {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};

/** One picture of `kind`; another `seed` gives another. */
export function clutter(kind: Clutter, seed: number, { width: W, height: H }: Size): Shade {
  const r = random(seed * 7919 + 13);
  const between = (a: number, b: number): number => a + r() * (b - a);
  const grey = new Float64Array(W * H).fill(150);
  /** Soft noise whose grains are `size` px wide. */
  const noise = (size: number, depth: number): void => {
    const wide = Math.ceil(W / size) + 2;
    const grid = Array.from({ length: wide * (Math.ceil(H / size) + 2) }, () => r() * 2 - 1);
    grey.forEach((v, i) => {
      const [u, w] = [(i % W) / size, Math.floor(i / W) / size];
      const [a, b] = [Math.floor(u), Math.floor(w)];
      const row = (k: number): number => grid[k * wide + a]! * (1 - u + a) + grid[k * wide + a + 1]! * (u - a);
      grey[i] = v + depth * (row(b) * (1 - w + b) + row(b + 1) * (w - b));
    });
  };
  /** A band `wide` px wide from row `top` over `long` rows, leaning by `lean` and bent by `bend` px. */
  const band = (lean: number, top: number, long: number, wide: number, shade: number, bend = 0, x = r() * W): void => {
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(H, top + long); y++) {
      const c = x + lean * (y - H / 2) + bend * ((y - H / 2) / H) ** 2;
      for (let at = Math.max(0, Math.ceil(c - wide / 2)); at < Math.min(W, c + wide / 2); at++) grey[y * W + at] = shade;
    }
  };
  const make: Record<Clutter, () => void> = {
    foliage: () => [3, 6, 12, 40].forEach((size) => noise(size, 45)),
    grass: () => { noise(60, 20); for (let i = 0; i < 900; i++) band(between(-0.45, 0.45), r() * H, between(30, 80), between(2, 4), between(60, 210), between(-30, 30)); },
    trunks: () => { noise(40, 20); for (let i = between(4, 14); i > 0; i--) band(between(-0.25, 0.25), between(0, 0.4) * H, between(0.4, 0.9) * H, between(6, 31), between(40, 90), between(-20, 20)); },
    branches: () => { noise(10, 20); for (let i = 0; i < 60; i++) band(between(-0.55, 0.55), between(0, 0.8) * H, between(60, 260), between(2, 10), between(50, 110), between(-40, 40)); },
    blobs: () => { noise(5, 10); for (let i = 0; i < 25; i++) { const [cx, cy, a, b, v] = [r() * W, r() * H, between(20, 140), between(20, 180), between(50, 230)]; grey.forEach((_, k) => { if (((k % W) - cx) ** 2 / a ** 2 + (Math.floor(k / W) - cy) ** 2 / b ** 2 < 1) grey[k] = v; }); } },
    people: () => { noise(80, 30); for (let i = 0; i < 6; i++) { const x = r() * W; band(between(-0.08, 0.08), 0.3 * H, 0.3 * H, 60, between(40, 200), 20, x); for (const leg of [-15, 15]) band(between(-0.15, 0.15), 0.6 * H, 0.35 * H, 20, between(40, 140), 0, x + leg); } },
    stripes: () => { const [fall, period] = [between(-1.5, 1.5), between(8, 38)]; grey.forEach((_, i) => (grey[i] = (((((i % W) * fall + Math.floor(i / W)) / period) % 1) + 1) % 1 > 0.5 ? 200 : 90)); },
    blocks: () => { for (let i = 0; i < 30; i++) band(between(-0.4, 0.4), r() * H, between(30, 230), between(20, 170), between(40, 240)); },
  };
  make[kind]();
  return (x, y) => grey[y * W + x]! + (r() - 0.5) * 8;
}
