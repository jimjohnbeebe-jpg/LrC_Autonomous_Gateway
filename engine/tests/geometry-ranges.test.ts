// The crop and Transform keys written without opening the photo in Develop (params\geometry-ranges.ts, issue #500), through
// sdkPassthrough: a key in `unranged` is one the photo is opened for. What Lightroom does with them is not tested here.

import { describe, expect, it } from "vitest";
import { loadDefaultParamMap, sdkPassthrough } from "../src/params/index.js";

const map = loadDefaultParamMap();
const PIPELINES = ["raw", "rendered"] as const;
const unranged = (settings: Record<string, number>, pipeline: (typeof PIPELINES)[number] = "raw") => sdkPassthrough(map, settings, { processVersion: "15.4", pipeline }).unranged;

const SLIDERS: Array<[string, number, number]> = [
  ["CropAngle", -45, 45],
  ["PerspectiveVertical", -100, 100],
  ["PerspectiveHorizontal", -100, 100],
  ["PerspectiveRotate", -10, 10],
  ["PerspectiveAspect", -100, 100],
  ["PerspectiveScale", 50, 150],
  ["PerspectiveX", -100, 100],
  ["PerspectiveY", -100, 100],
];

describe.each(PIPELINES)("crop and Transform ranges on a %s photo", (pipeline) => {
  it.each(SLIDERS)("%s: %d and %d are in range, a step beyond either is not", (key, min, max) => {
    for (const v of [min, (min + max) / 2, max]) expect(unranged({ [key]: v }, pipeline), String(v)).toEqual([]);
    for (const v of [min - 0.01, max + 0.01]) expect(unranged({ [key]: v }, pipeline), String(v)).toEqual([key]);
  });

  it.each(["PerspectiveUpright", "CropConstrainToWarp"])("%s: 0 and 1 only", (key) => {
    for (const v of [0, 1]) expect(unranged({ [key]: v }, pipeline)).toEqual([]);
    for (const v of [-1, 0.5, 2, 5]) expect(unranged({ [key]: v }, pipeline), String(v)).toEqual([key]);
  });

  it("takes a crop box, the whole photo included", () => {
    expect(unranged({ CropLeft: 0, CropTop: 0, CropRight: 1, CropBottom: 1 }, pipeline)).toEqual([]);
    expect(unranged({ CropLeft: 0.1, CropTop: 0.2, CropRight: 0.9, CropBottom: 0.8, CropAngle: -1.5 }, pipeline)).toEqual([]);
  });
});

describe("a crop that is no box within the photo", () => {
  it("lists an edge outside the photo", () => {
    expect(unranged({ CropLeft: -0.01, CropRight: 0.9 })).toEqual(["CropLeft"]);
    expect(unranged({ CropTop: 0.1, CropBottom: 1.01 })).toEqual(["CropBottom"]);
  });

  it("lists both edges when they are turned inside out or meet, and leaves the other pair alone", () => {
    expect(unranged({ CropLeft: 0.9, CropRight: 0.1, CropTop: 0, CropBottom: 1 })).toEqual(["CropLeft", "CropRight"]);
    expect(unranged({ CropTop: 0.5, CropBottom: 0.5 })).toEqual(["CropTop", "CropBottom"]);
  });

  it("lists an edge given without the opposite one: the photo's own could lie on the wrong side of it", () => {
    for (const key of ["CropLeft", "CropRight", "CropTop", "CropBottom"]) expect(unranged({ [key]: 0.5 })).toEqual([key]);
    expect(unranged({ CropLeft: 0.1, CropTop: 0.1 })).toEqual(["CropLeft", "CropTop"]);
  });
});

it("writes an out-of-range value as given, for Lightroom to decide, and still lists other keys", () => {
  const out = sdkPassthrough(map, { PerspectiveScale: 200, LensManualDistortionAmount: 10 }, { processVersion: "15.4", pipeline: "raw" });
  expect(out).toEqual({ sdk: { PerspectiveScale: 200, LensManualDistortionAmount: 10 }, unranged: ["PerspectiveScale", "LensManualDistortionAmount"], raw: ["PerspectiveScale", "LensManualDistortionAmount"] });
});
