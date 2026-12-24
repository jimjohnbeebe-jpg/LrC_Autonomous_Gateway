// `npm run develop-panels:check`'s pure parts (GitHub issue #309 group 2); the Lightroom run is docs\reports\phase11\DEVELOP-309.md.

import sharp from "sharp";
import { expect, it } from "vitest";
import { LINES, brightness, chart, detail, difference, inCrop, leans } from "../src/devtools/develop-panels-chart.js";
import { runSteps, type Check } from "../src/devtools/develop-panels-check.js";
import type { Tools } from "../src/mcp/index.js";

it("measures how far each of the chart's lines leans, in a crop too, and finds none where there is none", async () => {
  const jpeg = await chart();
  const wanted = { red: 7.47, blue: -7.47, green: 2.39, yellow: -1.91 };
  const at = await leans(jpeg);
  for (const [k, v] of Object.entries(wanted)) expect(at[k as keyof typeof at]).toBeCloseTo(v, 0);
  const crop = await sharp(jpeg).extract({ left: 180, top: 120, width: 1530, height: 960 }).jpeg({ quality: 90 }).toBuffer();
  const cropped = await leans(crop);
  for (const k of Object.keys(wanted) as Array<keyof typeof at>) expect(cropped[k]).toBeCloseTo(at[k] ?? 99, 0);
  const blank = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#fff" } }).jpeg().toBuffer();
  expect(await leans(blank)).toEqual({ red: null, blue: null, green: null, yellow: null });
});

it("gives a line's place in a crop", () => {
  const l = inCrop(LINES.red, [0.1, 0.1, 0.95, 0.9]);
  expect([l.x1, l.y1, l.x2, l.y2].map((v) => Math.round(v * 1000) / 1000)).toEqual([0.176, 0, 0.259, 1]);
});

it("tells brightness, fine detail and difference apart", async () => {
  const jpeg = await chart();
  const blurred = await sharp(jpeg).blur(8).jpeg({ quality: 95 }).toBuffer();
  const dark = await sharp(jpeg).linear(0.3, 0).jpeg({ quality: 95 }).toBuffer();
  expect(await detail(blurred, [0, 0, 1, 1])).toBeLessThan((await detail(jpeg, [0, 0, 1, 1])) * 0.7);
  expect(await brightness(dark, [0, 0, 1, 1])).toBeLessThan((await brightness(jpeg, [0, 0, 1, 1])) * 0.5);
  expect(await difference(jpeg, jpeg)).toBe(0);
  expect(await difference(jpeg, dark)).toBeGreaterThan(5);
});

it("passes no step when every tool fails, and still ends", async () => {
  const c: Check = {
    tools: {} as Tools,
    photos: { hills: "u1", rocks: "u2", chart: "u3", chartCopy: "u4", rocksName: "a.NEF" },
    outDir: "Z:\\none",
    render: () => chart(),
    select: () => Promise.resolve(),
    say: () => undefined,
    ask: () => Promise.resolve("y"),
    steps: [],
    answers: [],
  };
  await runSteps(c);
  expect(c.steps.length).toBeGreaterThanOrEqual(18);
  expect(c.steps.filter((s) => s.ok)).toEqual([]);
}, 60_000);
