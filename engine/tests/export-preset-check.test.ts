// The reader of `npm run export-preset:check` (GitHub issue #351) that judges a file's colour space, and its presets.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { changedPixels, writePreset } from "../src/devtools/export-preset-check.js";
import { iccName } from "../src/library/index.js";
import { parseTemplate } from "../src/library/lrtemplate.js";

describe("export-preset:check", () => {
  it("reads a profile's name", async () => {
    const jpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).withIccProfile("srgb").jpeg().toBuffer();
    expect(iccName((await sharp(jpeg).metadata()).icc)).toMatch(/srgb/i);
    expect(iccName(undefined)).toBe("");
  });

  it("sees a small mark, and nothing between equal files", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "avg-ep-"));
    const [plain, marked] = [path.join(dir, "a.png"), path.join(dir, "b.png")];
    const grey = () => sharp({ create: { width: 800, height: 800, channels: 3, background: "grey" } });
    await grey().png().toFile(plain);
    await grey().composite([{ input: { create: { width: 20, height: 10, channels: 3, background: "white" } }, left: 700, top: 780 }]).png().toFile(marked);
    expect(await changedPixels(plain, plain)).toBe(0);
    expect(await changedPixels(plain, marked)).toBe(200);
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes a preset the engine's parser reads back", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "avg-ep-"));
    writePreset(dir, "p", { export_destinationPathPrefix: "C:\\a \"b\"", size_maxWidth: 4, useWatermark: true });
    const value = parseTemplate(readFileSync(path.join(dir, "p.lrtemplate"))).get("value") as Map<string, unknown>;
    expect(Object.fromEntries(value)).toEqual({ export_destinationPathPrefix: "C:\\a \"b\"", size_maxWidth: 4, useWatermark: true });
    rmSync(dir, { recursive: true, force: true });
  });
});
