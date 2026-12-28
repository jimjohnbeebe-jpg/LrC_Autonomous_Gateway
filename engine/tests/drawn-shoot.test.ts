// The scenes check's drawn shoot (issue #401): cut as the check expects, on the pictures and settings it draws.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import os from "node:os";
import { DAY, PARTS, drawShoot, shotAt } from "../src/devtools/drawn-shoot.js";
import { beside } from "../src/devtools/perf-batches.js";
import { captureDate } from "../src/library/capture-date.js";
import { lightColor } from "../src/metrics/index.js";
import { driftOf } from "../src/mcp/scene-pick.js";
import { splitScenes, type Frame } from "../src/mcp/scenes.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "avg-shoot-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** As many of each part as the check in Lightroom draws (parity\auto\scenes-401.ts). */
const EACH = 30;

describe("drawShoot", () => {
  it("is cut into its five parts, and only the sunset drifts", async () => {
    const files = await drawShoot(dir, 2);
    expect(files).toHaveLength(10);
    expect((await sharp(files[0] as string).metadata()).exif).toBeDefined();
    const looks = await Promise.all(PARTS.map(async (_, part) => ({ ...(await lightColor(readFileSync(files[part * 2] as string))), sharpness: 1, clipped: 0 })));
    const frames = PARTS.flatMap((_, part) => Array.from({ length: EACH }, (_x, i): Frame => {
      const s = shotAt(part, i, EACH);
      const [one, of] = s.shutter.split("/").map(Number) as [number, number];
      const id = `${part}-${i}`;
      return { uuid: id, filename: id, file: id, seconds: s.seconds, capture_time: null, rating: 0, flag: 0, exposure: { shutter_speed: one / of, aperture: 4, iso: s.iso, bias: 0 }, look: looks[part]! };
    }));
    const scenes = splitScenes(frames, { gap_minutes: 3, sensitivity: "normal" });
    expect(scenes.map((s) => [s.frames.length, s.starts])).toEqual(PARTS.map((p) => [EACH, p.starts]));
    expect(scenes.map((s) => driftOf(s) !== null)).toEqual(PARTS.map((p) => "drifts" in p));
  });
  it("carries its capture day", async () => {
    const at = await captureDate(path.join(dir, "shoot-1-001.jpg"));
    expect(at && `${at.yyyy}-${at.mm}-${at.dd}`).toBe(DAY);
  });
});

describe("beside", () => {
  it("times the work and counts the pings that failed meanwhile", async () => {
    let n = 0;
    const client = { request: async () => { if (n++ === 1) throw new Error("no answer"); return { pong: true }; } } as never;
    const b = await beside(client, "x", 3, () => new Promise((r) => setTimeout(() => r(3), 60)), 10);
    expect(b).toMatchObject({ what: "x", asked: 3, done: 3, ping_errors: 1 });
    expect(b.pings).toBeGreaterThan(1);
  });
});
