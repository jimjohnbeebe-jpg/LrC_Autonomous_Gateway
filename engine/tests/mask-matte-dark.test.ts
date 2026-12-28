// The mask X-ray over dark places (src/metrics/mask-matte.ts, issue #400): white patches showed there in Lightroom twice.
// The made-up picture has what those places had: dark red bands and a dark slope, blacks that sink, JPEG blocks. The check's
// own test for patches (src/devtools/matte-evenness.ts) is tried on the same picture.

import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { evenness } from "../src/devtools/matte-evenness.js";
import { maskMatte, type MaskMatte, type Push } from "../src/metrics/index.js";

const [W, H] = [480, 320];
type Shape = (x: number, y: number) => number;
const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const soft = (t: number): number => t * t * (3 - 2 * t);
/** The check's own two soft masks: a gradient from y 0.3 to 0.7, and a feathered oval around (0.4, 0.5). */
const ramp: Shape = (_x, y) => soft(clamp((y - 0.3) / 0.4));
const around: Shape = (x, y) => Math.hypot((x - 0.4) / 0.2, (y - 0.5) / 0.25);
const oval: Shape = (x, y) => soft(clamp((1.25 - around(x, y)) / 0.9));

function color(x: number, y: number): [number, number, number] {
  if (x > 0.65 && y > 0.39 + 0.6 * (1 - x)) return [44, 20, 16];
  if (y > 0.31 && Math.abs(((y * 320 + 0.25 * x * 480) % 65) - 32) < 13) return [52, 30, 24];
  return y < 0.31 ? [150, 170, 200] : [150 + 40 * Math.sin(x * 14), 120, 90];
}
const speckle = ((): Float32Array => {
  let seed = 7;
  return Float32Array.from({ length: W * H }, () => 0.75 + ((seed = (seed * 48271) % 2147483647) / 2147483647) * 0.5);
})();

function render(ev: Shape): Promise<Buffer> {
  const out = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const [x, y] = [(i % W) / W, Math.floor(i / W) / H];
    const light = color(x, y).map((c) => (c / 255) ** 2.2 * (speckle[i] as number) * 2 ** ev(x, y));
    const luma = 0.21 * light[0]! + 0.72 * light[1]! + 0.07 * light[2]!;
    const sunk = Math.max(0, luma - Math.min(0.004, 0.9 * luma + 0.0004)) / luma; // blacks sink, as under a tone curve
    light.forEach((l, c) => void (out[i * 3 + c] = Math.round(255 * clamp((luma + (l - luma) * 1.3) * sunk) ** (1 / 2.2))));
  }
  return sharp(out, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 75 }).toBuffer();
}
let off: Buffer;
const whole = new Map<number, Push["whole"]>();
beforeAll(async () => {
  off = await render(() => 0);
  for (const push of [-4, 3]) whole.set(push, (await Promise.all([0.25, 0.5, 0.75, 1].map((s) => render(() => push * s)))) as unknown as Push["whole"]);
});
const matte = async (alpha: Shape, pushes: number[]): Promise<MaskMatte> =>
  (await maskMatte({ off, pushes: await Promise.all(pushes.map(async (push) => ({ whole: whole.get(push)!, masked: await render((x, y) => push * alpha(x, y)) }))) }))!;
const offBy = (m: MaskMatte, alpha: Shape, by: number, where: (i: number) => boolean = () => true): number =>
  (m.alpha.reduce((n, a, i) => n + (where(i) && Math.abs(a - alpha((i % W) / W, Math.floor(i / W) / H)) > by ? 1 : 0), 0) / m.alpha.length) * 100;

describe("maskMatte over dark places", () => {
  it.each([["gradient", ramp], ["oval", oval]])("measures a soft %s everywhere with a push down and one up", async (_name, alpha) => {
    const m = await matte(alpha, [-4, 3]);
    expect(m.unsure_pct).toBeLessThan(0.5);
    expect(offBy(m, alpha, 0.12)).toBeLessThan(0.1);
  });

  it("counts a dark place as not measured with a push down only, whatever it reads", async () => {
    const m = await matte(ramp, [-4]);
    expect(m.unsure_pct).toBeGreaterThan(15);
    expect(offBy(m, ramp, 0.2, (i) => m.sure[i] === 1)).toBeLessThan(0.1);
  });
});

describe("evenness", () => {
  it("finds the patches of a gradient measured with a push down only, and none with both", async () => {
    const [one, both] = [await matte(ramp, [-4]), await matte(ramp, [-4, 3])];
    const found = evenness(one.alpha, W, H, (_x, y) => y);
    expect(found.off_pct).toBeGreaterThan(1);
    expect(found.worst).not.toBeNull();
    expect(evenness(both.alpha, W, H, (_x, y) => y)).toEqual({ off_pct: 0, worst: null });
  });

  it("finds one white patch in a feathered oval, and says where", () => {
    const strength = Float32Array.from({ length: W * H }, (_, i) => oval((i % W) / W, Math.floor(i / W) / H));
    const line: Shape = (x, y) => around(x, y) / 2;
    expect(evenness(strength, W, H, line).off_pct).toBe(0);
    for (let y = 118; y < 138; y++) for (let x = 120; x < 150; x++) strength[y * W + x] = 1;
    const found = evenness(strength, W, H, line);
    expect(found.off_pct).toBeGreaterThan(0.1);
    expect(found.worst!.x * W).toBeGreaterThan(118);
    expect(found.worst!.x * W).toBeLessThan(152);
  });
});
