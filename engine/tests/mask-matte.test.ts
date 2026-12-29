// The mask X-ray's measurements (src/metrics/mask-matte.ts, mask-edges.ts; issue #400) on made-up renders whose mask is
// known: a noisy picture, exposure as a power of two on its light, saved as JPEG at the preview's quality.

import sharp from "sharp";
import { fault, type Cell } from "../src/metrics/mask-edges.js";
import { describe, expect, it } from "vitest";
import { maskEdges, maskMatte, type MaskMatte } from "../src/metrics/index.js";

const W = 640;
const H = 426;
type Shape = (x: number, y: number) => number;

/** The same speckle for every render of a picture. */
const speckle = ((): Float32Array => {
  let seed = 7;
  return Float32Array.from({ length: W * H }, () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 16);
})();
const encode = (light: number): number => 255 * Math.min(1, Math.max(0, light)) ** (1 / 2.2);

/** `scene`: the picture's level at a place; `ev`: how much its light is raised there. */
async function render(scene: Shape, ev: Shape): Promise<Buffer> {
  const out = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = Math.floor(i / W);
    const v = Math.max(0, scene(x, y) + (speckle[i] as number));
    out.fill(Math.round(encode((v / 255) ** 2.2 * 2 ** ev(x, y))), i * 3, i * 3 + 3);
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 75 }).toBuffer();
}
const matte = async (scene: Shape, alpha: Shape, push = -4): Promise<MaskMatte> => {
  const [off, masked, ...whole] = await Promise.all([render(scene, () => 0), render(scene, (x, y) => push * alpha(x, y)), ...[0.25, 0.5, 0.75, 1].map((s) => render(scene, () => push * s))]);
  return (await maskMatte({ off: off as Buffer, pushes: [{ whole: whole as [Buffer, Buffer, Buffer, Buffer], masked: masked as Buffer }] })) as MaskMatte;
};
const error = (m: MaskMatte, alpha: Shape, where: (x: number, y: number) => boolean = () => true): number => {
  let sum = 0;
  let n = 0;
  m.alpha.forEach((a, i) => {
    const x = i % W;
    const y = Math.floor(i / W);
    if (!where(x, y)) return;
    sum += Math.abs(a - alpha(x, y));
    n++;
  });
  return sum / n;
};
const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const hills: Shape = (x, y) => 150 + 60 * Math.sin(x / 70) * Math.cos(y / 50);
const oval: Shape = (x, y) => clamp((1 - Math.hypot((x - 320) / 200, (y - 213) / 130)) / 0.5);
const disc = (r: number, blur = 1.5): Shape => (x, y) => clamp((r - Math.hypot(x - 320, y - 213)) / (2 * blur) + 0.5);

describe("maskMatte", () => {
  it("measures a feathered shape within 3 %", async () => {
    const m = await matte(hills, oval);
    expect(error(m, oval)).toBeLessThan(0.03);
    expect(m.unsure_pct).toBeLessThan(1);
    expect(m.box!.x).toBeCloseTo(120 / W, 1);
    expect(m.box!.w).toBeCloseTo(400 / W, 1);
    expect(m.soft_pct).toBeGreaterThan(m.full_pct);
  });

  it("measures a dark picture with a push up", async () => {
    const m = await matte((x, y) => hills(x, y) / 4, oval, 3);
    expect(error(m, oval)).toBeLessThan(0.05);
  });

  it("fills black places in from around them, and counts them", async () => {
    const holed: Shape = (x, y) => (x > 300 && x < 340 && y > 200 && y < 230 ? 0 : hills(x, y));
    const m = await matte(holed, oval);
    expect(m.unsure_pct).toBeGreaterThan(0.1);
    expect(error(m, oval, (x, y) => holed(x, y) === 0)).toBeLessThan(0.1);
  });

  it("shows no full strength in the soft zone where the push drives a dark place to black before its end", async () => {
    // A black point: everything under level 28 is 0, as a dark saturated place in a photo.
    const crushed = async (ev: Shape): Promise<Buffer> => sharp(await render(dark, ev)).linear(1, -28).jpeg({ quality: 75 }).toBuffer();
    const inside = (x: number): boolean => x > 220 && x < 420;
    const dark: Shape = (x, y) => (inside(x) ? 50 : hills(x, y));
    const ramp: Shape = (_x, y) => clamp((y / H - 0.3) / 0.4);
    const [off, masked, ...whole] = await Promise.all([crushed(() => 0), crushed((x, y) => -4 * ramp(x, y)), ...[0.25, 0.5, 0.75, 1].map((s) => crushed(() => -4 * s))]);
    const m = (await maskMatte({ off: off!, pushes: [{ whole: whole as [Buffer, Buffer, Buffer, Buffer], masked: masked! }] }))!;
    let full = 0;
    m.alpha.forEach((a, i) => void (a > 0.95 && inside(i % W) && ramp(0, Math.floor(i / W)) < 0.75 && full++));
    expect(full).toBe(0);
    expect(m.unsure_pct).toBeGreaterThan(5);
    expect(m.sure.reduce((n, v) => n + v, 0) / m.sure.length).toBeCloseTo(1 - m.unsure_pct / 100, 2);
  });

  it("says when a mask is empty, and when it is everywhere", async () => {
    expect(await matte(hills, () => 0)).toMatchObject({ covered_pct: 0, box: null });
    expect(await matte(hills, () => 1)).toMatchObject({ covered_pct: 100, full_pct: expect.closeTo(100, 0), unsure_pct: 0 });
  });

  it("gives nothing for renders of different sizes", async () => {
    const a = await render(hills, () => 0);
    const small = await sharp(a).resize(320).jpeg().toBuffer();
    expect(await maskMatte({ off: a, pushes: [{ whole: [a, a, a, a], masked: small }] })).toBeNull();
  });
});

describe("maskEdges", () => {
  /** A dark round subject of 100 px on a light ground; the mask is a disc of `r`, raising its light by `ev`. */
  const scene: Shape = (x, y) => 200 - 130 * disc(100)(x, y);
  const check = async (alpha: Shape, ev = 1) => {
    const m = await matte(scene, alpha);
    return (await maskEdges(m, await render(scene, () => 0), await render(scene, (x, y) => ev * alpha(x, y))))!;
  };

  it("finds nothing where the mask sits on the subject's edge", async () => {
    const e = await check(disc(100));
    expect(e.checked_pct).toBeGreaterThan(90);
    expect(e).toMatchObject({ halo: null, spill: null, soft_pct: 0 });
  });

  it("finds the untreated rim of a mask that is too small, and how wide it is", async () => {
    const e = await check(disc(95));
    expect(e.spill).toBeNull();
    expect(e.halo!.share_pct).toBeGreaterThan(80);
    expect(Math.abs(e.halo!.width_px - 5)).toBeLessThanOrEqual(2);
    expect(e.halo!.visible).toBeGreaterThan(8);
    expect(e.halo!.places).toHaveLength(1);
  });

  it("finds the spill of a mask that is too large", async () => {
    const e = await check(disc(105));
    expect(e.halo).toBeNull();
    expect(e.spill!.share_pct).toBeGreaterThan(80);
    expect(Math.abs(e.spill!.width_px - 5)).toBeLessThanOrEqual(2);
  });

  it("finds the one place where the mask goes over, and boxes it", async () => {
    const bump: Shape = (x, y) => Math.max(disc(100)(x, y), clamp((50 - Math.hypot(x - 378, y - 213)) / 3 + 0.5));
    const e = await check(bump);
    expect(e.spill!.share_pct).toBeLessThan(25);
    const box = e.spill!.places[0]!;
    expect(box.x + box.w / 2).toBeCloseTo(422 / W, 1);
    expect(box.y + box.h / 2).toBeCloseTo(0.5, 1);
  });

  it("names a rim strong on one stretch only, and boxes that stretch, though most of the edge is faint", async () => {
    const at = async (ev: Shape) => (await maskEdges(await matte(scene, disc(95)), await render(scene, () => 0), await render(scene, (x, y) => ev(x, y) * disc(95)(x, y))))!;
    const faint = (await at(() => 0.4)).halo!;
    expect(faint).toMatchObject({ noticeable: false });
    const e = (await at((x) => (x > 380 ? 1.5 : 0.4))).halo!;
    expect(e.noticeable).toBe(true);
    expect(e.share_pct).toBeLessThan(40);
    expect(e.visible).toBeGreaterThanOrEqual(10);
    for (const p of e.places) expect(p.x * W).toBeGreaterThan(350);
  });

  it("works the strength to hide a spill at out from its strongest stretches (Jim's sky, 2026-12-29)", () => {
    // Shares of the edge and strengths as measured there: 20.2 % from 10 on with 14 in the middle, 7.3 % still at 12.6 after 64 %. The single strengths are made up to fit.
    const rows: Array<[number, number]> = [[798, 5], [32, 10.5], [32, 12], [32, 13], [33, 14], [20, 17], [25, 19.7], [28, 24]];
    const cells = (keep: number): Cell[] => rows.flatMap(([n, v], y) => [0, 1].map((x) => ({ x, y, n: n / 2, halo: 0, haloShown: 0, spill: 9, spillShown: v * keep })));
    const at = (keep: number) => fault(cells(keep), "spill", "spillShown", { width: W, height: H })!;
    expect(at(1)).toMatchObject({ share_pct: 20.2, visible: 14, noticeable: true, strong: 19.7 });
    expect(at(0.64)).toMatchObject({ share_pct: 7.3, visible: 12.6, noticeable: true }); // what the old advice led to
    expect(at(Math.floor((10 / at(1).strong) * 90) / 100).noticeable).toBe(false);
  });

  it("reads a mask with a gap just inside its edge without making its effect up", async () => {
    const ring: Shape = (x, y) => Math.max(disc(100)(x, y) * (1 - disc(94)(x, y)), disc(90)(x, y));
    const e = await check(ring);
    for (const f of [e.halo, e.spill]) if (f) expect(f.visible).toBeLessThan(40);
  });

  it("does not check an edge whose strength was filled in, not measured", async () => {
    const m = await matte(scene, disc(95));
    m.sure.fill(0);
    expect(await maskEdges(m, await render(scene, () => 0), await render(scene, disc(95)))).toMatchObject({ checked_pct: 0, halo: null, spill: null });
  });

  it("does not check a feathered mask, and calls an edit nobody can see neither", async () => {
    expect(await check(oval)).toMatchObject({ checked_pct: 0, halo: null, spill: null });
    expect(await check(disc(95), 0.05)).toMatchObject({ halo: null, spill: null });
  });
});
