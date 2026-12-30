// The change map (issue #400, first slice): the measurement on made-up pictures, then return_image "change_map" of
// the mask tools against the Lightroom simulator, whose render is brightened inside a box while the photo has masks.

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { changeMap } from "../src/metrics/index.js";
import { MASK_TABLE_KEY } from "../src/params/index.js";
import type { FakeHandler } from "./helpers/fake-plugin.js";
import { ID, clean, lr, manager, plugin, useSessionHarness } from "./helpers/session-harness.js";

const W = 600;
const H = 400;
/** A noisy picture, `gain` brighter in the box x 60-240, y 100-300, as a JPEG at the engine's default quality. */
async function picture(gain: number, width = W, specks: Array<[number, number]> = []): Promise<Buffer> {
  let seed = 7;
  const noise = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5;
  const px = Buffer.alloc(width * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < width; x++) {
      const inside = (x >= 60 && x < 240 && y >= 100 && y < 300) || specks.some(([a, b]) => Math.abs(x - a) < 2 && Math.abs(y - b) < 2);
      const level = 110 + 30 * Math.sin(x / 9) + 40 * noise();
      for (let c = 0; c < 3; c++) px[(y * width + x) * 3 + c] = Math.max(0, Math.min(255, (level + 10 * noise()) * (inside ? gain : 1)));
    }
  }
  return sharp(px, { raw: { width, height: H, channels: 3 } }).jpeg({ quality: 75 }).toBuffer();
}

describe("changeMap", () => {
  it.each([1.05, 0.95, 1.6])("finds the box brightened by %f, and nothing outside it but its rim", async (gain) => {
    const map = await changeMap(await picture(1), await picture(gain));
    expect(map?.changed_pct).toBeGreaterThan(14);
    expect(map?.changed_pct).toBeLessThan(17); // the box is 15 %
    expect(map?.box?.x).toBeCloseTo(0.1, 1);
    expect(map?.box?.y).toBeCloseTo(0.25, 1);
    expect(map?.box?.w).toBeCloseTo(0.3, 1);
    expect(map?.box?.h).toBeCloseTo(0.5, 1);
    let far = 0;
    map?.distance.forEach((d, i) => { if (d >= 0.8 && i % W >= 260) far++; });
    expect(far).toBe(0);
  });

  it("leaves lone marks out, of the map and of the box (the Lightroom check of 2026-12-28)", async () => {
    const marks: Array<[number, number]> = [[10, 200], [25, 40], [420, 380], [560, 20], [590, 210]];
    const map = await changeMap(await picture(1), await picture(1.6, W, marks));
    const clean = await changeMap(await picture(1), await picture(1.6));
    expect(map?.box).toEqual(clean?.box);
    for (const [x, y] of marks) expect(map?.distance[y * W + x]).toBe(0);
  });

  it("leaves faint specks out of a proof and counts them, but keeps a small strong change (issue #373)", async () => {
    const W2 = 800;
    const draw = async (after: boolean): Promise<Buffer> => {
      const px = Buffer.alloc(W2 * H * 3, 120);
      const add = (x: number, y: number, size: number, by: number): void => {
        for (let j = y; j < y + size; j++) for (let i = x; i < x + size; i++) for (let c = 0; c < 3; c++) px[(j * W2 + i) * 3 + c] = 120 + by;
      };
      if (after) {
        add(500, 200, 100, 80); // the removal
        for (const [x, y] of [[41, 41], [201, 330], [401, 57], [700, 370]] as const) add(x, y, 5, 8); // specks
        add(120, 200, 5, 80); // as small, and strong
      }
      return sharp(px, { raw: { width: W2, height: H, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
    };
    const map = (await changeMap(await draw(false), await draw(true), { proof: true }))!;
    expect(map.left_out.marks).toBe(4);
    expect(map.distance[43 * W2 + 43]).toBe(0);
    expect(map.distance[202 * W2 + 122]).toBeGreaterThan(5);
    expect(map.box!.x).toBeGreaterThan(0.1); // the strong small one, not the speck at 0.05
    expect(map.box!.x + map.box!.w).toBeLessThan(0.8);
  });

  it("finds nothing between two equal renders, and cannot compare two sizes", async () => {
    const same = await picture(1);
    expect(await changeMap(same, same)).toMatchObject({ changed_pct: 0, box: null, strength: 0 });
    expect(await changeMap(same, await picture(1, 500))).toBeNull();
  });
});

describe("mask tools with return_image change_map", () => {
  useSessionHarness();
  const pass = { session_id: ID, rationale: "test", return_image: "change_map" as const };
  const RADIAL = { kind: "radial", name: "AVG oval", geometry: { left: 0.1, top: 0.25, right: 0.4, bottom: 0.75 }, sliders: { "local.exposure": 1 } };
  let exports = 0;

  /** While the photo has masks, its render gets a lighter box (`add` levels) at x 0.1-0.4, y 0.25-0.75. */
  function masksShow(add: number): void {
    exports = 0;
    const real = plugin.handlers.get("export_preview") as FakeHandler;
    plugin.handlers.set("export_preview", async (p, id) => {
      exports++;
      const answer = await real(p, id);
      const res = (answer as unknown as { payload: { path: string } }).payload;
      const lift = ((lr.settings[MASK_TABLE_KEY] ?? []) as unknown[]).length > 0 ? add : 0; // written again either way, so that both renders are JPEGs of a JPEG
      const { data, info } = await sharp(res.path).raw().toBuffer({ resolveWithObject: true });
      for (let y = Math.round(info.height / 4); y < info.height * 0.75; y++) {
        for (let i = (y * info.width + Math.round(info.width / 10)) * 3, end = (y * info.width + Math.round(info.width * 0.4)) * 3; i < end; i++) data[i] = Math.min(255, (data[i] as number) + lift);
      }
      await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).jpeg({ quality: Number(p["quality"]) }).toFile(res.path);
      return answer;
    });
  }
  const begin = async (add = 0): Promise<void> => {
    clean();
    if (add > 0) masksShow(add);
    await manager.begin({ max_passes: 4, intent_id: "test_plain", return_image: "none" });
  };

  it("shows where the pass changed the photo, beside the result, from the pass's own renders", async () => {
    await begin(12);
    const atBegin = exports;
    const out = await manager.createMask({ ...pass, ...RADIAL });
    expect(out.json["change_map"]).toMatchObject({ shown: true, shows: "what this pass changed, not the mask itself" });
    const { box, changed_pct } = out.json["change_map"] as { box: { x: number; w: number }; changed_pct: number };
    expect(box.x).toBeCloseTo(0.1, 1);
    expect(box.w).toBeCloseTo(0.3, 1);
    expect(changed_pct).toBeGreaterThan(13);
    expect(exports - atBegin).toBe(1); // the pass's one render; the one before it is lr_begin_session's
    const { data, info } = await sharp(out.image as Buffer).raw().toBuffer({ resolveWithObject: true });
    let red = 0;
    for (let i = 0; i < data.length; i += info.channels) if ((data[i] as number) > (data[i + 1] as number) + 60 && (data[i] as number) > (data[i + 2] as number) + 60) red++;
    expect(red / (info.width * info.height)).toBeGreaterThan(0.04);
  });

  it("says so when nothing visible changed, and returns the photo", async () => {
    await begin();
    const out = await manager.createMask({ ...pass, ...RADIAL });
    expect(out.json["change_map"]).toMatchObject({ shown: false, reason: expect.stringContaining("too small to show") });
    expect(out.image).toBeInstanceOf(Buffer);
  });

  it("says so when the pass was undone", async () => {
    await begin(255);
    const out = await manager.createMask({ ...pass, ...RADIAL });
    expect(out.json["undone"]).toBeDefined();
    expect(out.json["change_map"]).toMatchObject({ shown: false, reason: expect.stringContaining("undone") });
  });

  it("is not in the answer unless asked for", async () => {
    await begin();
    expect((await manager.createMask({ ...pass, ...RADIAL, return_image: "none" })).json["change_map"]).toBeUndefined();
  });
});
