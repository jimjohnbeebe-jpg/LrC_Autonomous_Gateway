// Issue #405: the picture of a photo file before import (preview\camera-picture.ts, raw-container.ts), and the date and
// exposure from the same bytes. The raws are built by helpers\raw-files.ts; one case reads the repo's own fixtures\.

import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { captureDate, readCaptureDate, readExposure } from "../src/library/index.js";
import { cameraPicture } from "../src/preview/index.js";
import { cr3, nef, picture, raf, rw2, withExif, type Shot } from "./helpers/raw-files.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "avg-camera-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let small: Buffer;
let large: Buffer;
beforeAll(async () => {
  [small, large] = await Promise.all([picture(900, 600), picture(2400, 1600)]);
});

const shot: Shot = { orientation: 8, date: "2026:09:06 11:12:07", subsec: "25", exposure: [[1, 250], [28, 10], 400] };
const file = (name: string, content: Buffer): string => {
  writeFileSync(path.join(dir, name), content);
  return path.join(dir, name);
};
const show = (f: string, longEdge = 800, region?: { x: number; y: number; w: number; h: number }) => cameraPicture(f, { longEdge, quality: 80, region });
/** The edge the picture is darkest at: "left" as built, "bottom" after a quarter turn against the clock. */
async function darkEdge(jpeg: Buffer): Promise<string> {
  const { data } = await sharp(jpeg).greyscale().resize(3, 3, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const at = (...i: number[]) => i.reduce((n, k) => n + data[k]!, 0);
  const edges = { top: at(0, 1, 2), bottom: at(6, 7, 8), left: at(0, 3, 6), right: at(2, 5, 8) };
  return Object.entries(edges).sort((a, b) => a[1] - b[1])[0]![0];
}

describe("cameraPicture", () => {
  it.each([
    ["NEF", () => nef([small, large], shot)],
    ["big-endian NEF", () => nef([small, large], shot, { le: false })],
    ["DNG with its previews in strips", () => nef([small, large], shot, { strip: true })],
    ["CR3", () => cr3(large, small, shot)],
  ])("%s: the smaller JPEG for a sheet, the full one for a region, upright by the raw's own tag", async (name, make) => {
    const f = file(`${name.replace(/\W/g, "")}.${name.includes("DNG") ? "dng" : name === "CR3" ? "CR3" : "NEF"}`, make());
    const p = await show(f);
    expect(p).toMatchObject({ source: "camera_jpeg", width: 533, height: 800, full: { width: 600, height: 900 } });
    expect(await darkEdge(p.jpeg)).toBe("bottom");
    const r = await show(f, 1920, { x: 0, y: 0.5, w: 0.5, h: 0.25 });
    expect(r).toMatchObject({ width: 800, height: 600, scale: 1, full: { width: 1600, height: 2400 } });
    expect(readCaptureDate(p.exif)).toMatchObject({ yyyy: "2026", time: "11:12:07", subsec: "25" });
    expect(readExposure(p.exif)).toMatchObject({ seconds: 0.004, f_number: 2.8, iso: 400, ev: -2.29 });
    expect(await captureDate(f)).toMatchObject({ dd: "06", time: "11:12:07" });
  });

  it("RAF and RW2: the one JPEG they hold, a tag of its own first", async () => {
    const own = withExif(small, { ...shot, orientation: 6 });
    const p = await show(file("a.RAF", raf(own)));
    expect(p).toMatchObject({ source: "camera_jpeg", width: 533, height: 800 });
    expect(await darkEdge(p.jpeg)).toBe("top");
    expect(await captureDate(path.join(dir, "a.RAF"))).toMatchObject({ yyyy: "2026", mm: "09" });
    const q = await show(file("a.RW2", rw2(small, { ...shot, orientation: 3 })));
    expect([q.width, await darkEdge(q.jpeg)]).toEqual([800, "right"]);
    expect(await captureDate(path.join(dir, "a.RW2"))).toMatchObject({ yyyy: "2026", mm: "09" });
  });

  it("does not turn a picture that is on end already", async () => {
    const p = await show(file("up.NEF", nef([await sharp(small).rotate(270).jpeg().toBuffer()], shot)));
    expect([p.width, p.height]).toEqual([533, 800]);
  });

  it("shows a JPEG and a PNG as they are, upright, and never enlarges", async () => {
    const p = await show(file("a.jpg", withExif(small, { orientation: 8 })));
    expect(p).toMatchObject({ source: "file", width: 533, height: 800 });
    expect(await darkEdge(p.jpeg)).toBe("bottom");
    expect(await show(file("b.png", await sharp(small).resize(300).png().toBuffer()))).toMatchObject({ source: "file", width: 300, height: 200, scale: 1 });
  });

  it("says why a file cannot be shown: cut off, no picture in it, another kind, never a hang", async () => {
    const whole = nef([small, large], shot);
    await expect(show(file("cut.NEF", whole.subarray(0, 60)))).rejects.toThrow(/no camera picture|past the end|ends early/);
    await expect(show(file("none.NEF", nef([], shot)))).rejects.toThrow("no camera picture");
    await expect(show(file("text.CR3", Buffer.from("not a photo at all")))).rejects.toThrow("layout");
    await expect(show(file("empty.ARW", Buffer.alloc(0)))).rejects.toThrow();
    await expect(show(file("a.heic", Buffer.alloc(9)))).rejects.toThrow("before it is imported");
    // A table that names itself as the next one.
    const loop = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 8, 0, 0, 0]);
    await expect(show(file("loop.NEF", loop))).rejects.toThrow("no camera picture");
  });

  const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures");
  it.skipIf(!existsSync(fixtures))("finds a picture of at least 1600 px in each real NEF (local only: fixtures are not in git)", async () => {
    const nefs = readdirSync(fixtures).filter((f) => /\.nef$/i.test(f));
    expect(nefs.length).toBeGreaterThan(0);
    for (const f of nefs) expect(Math.max(...Object.values((await show(path.join(fixtures, f), 1920)).full)), f).toBeGreaterThanOrEqual(1600);
  });
});
