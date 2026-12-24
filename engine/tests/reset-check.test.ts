// lr_reset's check of what the Reset left (params\reset-check.ts), after upstream PR #545: the keys it names are
// Lightroom's own, and its answer depends on the values before and after only.

import { expect, it } from "vitest";
import { loadDefaultSdkKeys, resetKept } from "../src/params/index.js";
import { RESET_CHECKED_KEYS } from "../src/params/reset-check.js";

it("checks only keys of both pinned dumps", () => {
  const { raw, rendered } = loadDefaultSdkKeys();
  for (const key of RESET_CHECKED_KEYS) {
    expect(() => raw.get(key), key).not.toThrow();
    expect(() => rendered.get(key), key).not.toThrow();
  }
});

it("names what was off its default and kept its value, not what moved or was at its default", () => {
  const before = { Exposure2012: 1, Contrast2012: 20, Clarity2012: 0, PerspectiveScale: 100, PerspectiveUpright: 1, CropRight: 0.8, CropBottom: 1, MaskGroupBasedCorrections: [{ What: "Correction" }] };
  expect(resetKept(before, { ...before, Contrast2012: 5 })).toEqual({ settings: ["CropRight", "PerspectiveUpright", "exposure"], masks: 1 });
  expect(resetKept({ ...before, MaskGroupBasedCorrections: [] }, before)).toMatchObject({ masks: 0 });
  expect(resetKept({}, {})).toEqual({ settings: [], masks: 0 });
});
