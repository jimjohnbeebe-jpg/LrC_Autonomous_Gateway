// Issue #405: the capture date of raws whose Exif is not at the start as in a NEF: CR3 and RAF (library\raw-exif.ts), and
// RW2, whose TIFF header has a number of its own. The raws are built by helpers\raw-files.ts, not by a camera.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { captureDate } from "../src/library/index.js";
import { cr3, picture, raf, rw2, withExif, type Shot } from "./helpers/raw-files.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "avg-raw-exif-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let jpeg: Buffer;
beforeAll(async () => {
  jpeg = await picture(900, 600);
});
const shot: Shot = { orientation: 8, date: "2026:09:06 11:12:07", subsec: "25" };
const dateOf = (name: string, content: Buffer) => {
  writeFileSync(path.join(dir, name), content);
  return captureDate(path.join(dir, name));
};

it.each([
  ["CR3", () => cr3(jpeg, jpeg, shot)],
  ["RAF", () => raf(withExif(jpeg, shot))],
  ["RW2", () => rw2(jpeg, shot)],
])("reads the date of a %s", async (ext, make) => {
  expect(await dateOf(`a.${ext}`, make())).toEqual({ yyyy: "2026", mm: "09", dd: "06", time: "11:12:07", subsec: "25" });
});

it("gives null, never a throw, for a file that is cut off, empty, or of another kind", async () => {
  expect(await dateOf("cut.RAF", raf(withExif(jpeg, shot)).subarray(0, 300))).toBeNull();
  expect(await dateOf("cut.CR3", cr3(jpeg, jpeg, shot).subarray(0, 100))).toBeNull();
  expect(await dateOf("empty.CR3", Buffer.alloc(0))).toBeNull();
  expect(await dateOf("text.CR3", Buffer.from("not a photo at all"))).toBeNull();
  expect(await captureDate(path.join(dir, "missing.RAF"))).toBeNull();
});
