// `npm run audit:check -- --fixes` without Lightroom: its two measurements, and that nothing passes when every tool fails.

import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { expect, it } from "vitest";
import { colour, hasPosition, keywordReads, runFixSteps } from "../src/devtools/fix-steps.js";
import type { Step } from "../src/devtools/library-check.js";
import type { Tools } from "../src/mcp/index.js";

const plain = (background: string) => sharp({ create: { width: 90, height: 60, channels: 3, background } }).jpeg();

it("tells a grey picture from a colored one", async () => {
  expect(await colour(await plain("#a05030").toBuffer())).toBeGreaterThan(50);
  expect(await colour(await plain("#808080").toBuffer())).toBeLessThan(2);
});

it("finds a GPS position in EXIF and in XMP, and none in a file with other EXIF", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-fix-steps-"));
  const at = async (name: string, img: Sharp) => (await img.toFile(path.join(dir, name)), hasPosition(path.join(dir, name)));
  expect(await at("exif.jpg", plain("#fff").withExif({ IFD0: { Make: "x" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "47/1 36/1 0/1" } }))).toBe(true);
  expect(await at("xmp.jpg", plain("#fff").withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="47,36N"/></rdf:RDF></x:xmpmeta>'))).toBe(true);
  expect(await at("other.jpg", plain("#fff").withExif({ IFD0: { Make: "x" } }))).toBe(false);
  expect(await at("none.jpg", plain("#fff"))).toBe(false);
});

it("passes no step when every tool fails", async () => {
  const steps: Step[] = [];
  const log = { tools: {} as Tools, say: () => undefined, steps };
  await runFixSteps({ ...log, photos: { one: "A", sameA: "B", sameB: "C", lost: "D" }, outDir: "Z:\\none", folder: "Z:\\a", run: "x", settleMs: 0, render: () => plain("#a05030").toBuffer() });
  await keywordReads(log);
  expect(steps).toHaveLength(8);
  expect(steps.filter((s) => s.ok)).toEqual([]);
});
