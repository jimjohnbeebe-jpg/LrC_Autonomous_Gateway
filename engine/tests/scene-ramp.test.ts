// lr_sync_scenes (GitHub issue #401): what each photo of a scene gets (src/mcp/scene-ramp.ts, src/sync/blend.ts).

import { describe, expect, it } from "vitest";
import type { Exposure } from "../src/mcp/brackets.js";
import { MAX_EV, even, ramp } from "../src/mcp/scene-ramp.js";
import type { Frame } from "../src/mcp/scenes.js";
import { blend, heldBack, jumpsOf } from "../src/sync/index.js";

/** `ev`: how much more light the camera let in than in the first frame. */
const frame = (n: number, ev: number, seconds = n * 60, bias = 0): Frame => {
  const exposure: Exposure = { shutter_speed: 0.001 * 2 ** ev, aperture: 8, iso: 100, bias };
  return { uuid: `P${n}`, filename: null, file: `P${n}`, seconds, capture_time: null, rating: 0, flag: 0, exposure, look: null };
};
const third = (ev: number): number => Math.round(ev * 3) / 3;

describe("even", () => {
  it("takes the camera's own differences out, and leaves another picture alone", () => {
    const frames = [frame(0, 0), frame(1, 1 / 3), frame(2, -1), frame(3, 3), { ...frame(4, 0), exposure: undefined }];
    expect(even(frames, frames[0]!).map((p) => [p.uuid, p.ev, p.far])).toEqual([["P1", -0.33, undefined], ["P2", 1, undefined], ["P3", 0, true], ["P4", 0, undefined]]);
  });
});

describe("even, a while after the edited photo", () => {
  it("marks a shift for a look at the render, because the light may have changed instead of the camera", () => {
    const frames = [frame(0, 0), frame(1, -1, 59), frame(2, -1, 60), frame(3, -1 / 3, 600)];
    expect(even(frames, frames[0]!).map((p) => p.check)).toEqual([undefined, true, undefined]);
  });
  it("takes back only what the shift overdid, never more than the shift", () => {
    // A sunrise [handle: docs\\reports\\phase11\\SCENES-401.md "Observed"]: 75 in the edited photo, 126 and 167 after +1.06.
    expect(heldBack(0.2, 1.26, 126, 75)).toBeCloseTo(0.2, 1);
    expect(heldBack(0.2, 1.26, 167, 75)).toBe(0.2);
    expect(heldBack(0, 1, 90, 75)).toBeCloseTo(0.63, 1);
    expect([heldBack(0, 1, 80, 75), heldBack(0, 1, 40, 75), heldBack(0, -1, 110, 75), heldBack(0, 0, 200, 75)]).toEqual([1, 1, -1, 0]);
    expect(heldBack(0, -1, 40, 75)).toBe(0);
  });
});

describe("ramp", () => {
  it("goes one way through a sunset and takes the camera's steps out", () => {
    // Four stops darker over 40 frames; the camera follows in thirds, one step behind the light.
    const frames = Array.from({ length: 41 }, (_, i) => frame(i, third(i / 10)));
    const out = ramp(frames, frames[0]!, frames[40]!);
    expect(out).toHaveLength(39);
    const ws = out.map((p) => p.w);
    expect(ws.every((w, i) => i === 0 || w >= ws[i - 1]!)).toBe(true);
    expect(ws[19]).toBeCloseTo(0.5, 1);
    // What is left of the brightness between neighbours: the camera's third becomes a slope.
    const total = [0, ...out.map((p, i) => p.ev + third((i + 1) / 10) - (i + 1) / 10)];
    const jump = Math.max(...total.slice(1).map((v, i) => Math.abs(v - total[i]!)));
    expect(jump).toBeLessThan(0.12);
    expect(out.some((p) => p.ev !== 0)).toBe(true);
  });

  it("follows the light, not only the clock, and a flash frame pulls nothing", () => {
    // Even for 20 frames, then two stops in 10, then even again.
    const course = (i: number): number => third(i < 20 ? 0 : i < 30 ? (i - 20) / 5 : 2);
    const frames = Array.from({ length: 51 }, (_, i) => frame(i, i === 10 ? 4 : course(i)));
    const out = new Map(ramp(frames, frames[0]!, frames[50]!).map((p) => [p.uuid, p]));
    expect(out.get("P15")!.w).toBeLessThan(0.2);
    expect(out.get("P35")!.w).toBeGreaterThan(0.8);
    expect(out.get("P10")).toMatchObject({ ev: 0, far: true });
    expect(Math.abs(out.get("P9")!.ev)).toBeLessThan(0.1);
  });

  it("goes by the clock without exposure settings, and gives photos outside the two the nearer look", () => {
    const frames = Array.from({ length: 6 }, (_, i) => ({ ...frame(i, 0), exposure: undefined }));
    expect(ramp(frames, frames[1]!, frames[4]!).map((p) => [p.uuid, p.w, p.ev])).toEqual([["P0", 0, 0], ["P2", 0.333, 0], ["P3", 0.667, 0], ["P5", 1, 0]]);
  });

  it("never shifts by more than MAX_EV", () => {
    const frames = Array.from({ length: 30 }, (_, i) => frame(i, Math.sin(i * 7) * 3));
    expect(ramp(frames, frames[0]!, frames[29]!).every((p) => Math.abs(p.ev) <= MAX_EV)).toBe(true);
  });
});

describe("blend", () => {
  const [a, b] = [
    { exposure: 0, temperature: 5000, contrast: 10, "grading.shadows.hue": 350, "grading.shadows.sat": 20, "tone_curve.master": [0, 0, 255, 255], camera_profile: "Adobe Color" },
    { exposure: 1, temperature: 10000, contrast: 21, "grading.shadows.hue": 30, "grading.shadows.sat": 40, "tone_curve.master": [0, 20, 128, 128, 255, 235], camera_profile: "Adobe Landscape" },
  ];
  it("is each photo's own look at the ends", () => {
    expect(blend(a, b, 0)).toEqual(a);
    expect(blend(a, b, 1)).toEqual(b);
  });
  it("lies in between half way, white balance in mired and a hue the short way round", () => {
    expect(blend(a, b, 0.5)).toEqual({ exposure: 0.5, temperature: 6667, contrast: 16, "grading.shadows.hue": 10, "grading.shadows.sat": 30, "tone_curve.master": [0, 10, 128, 128, 255, 245], camera_profile: "Adobe Landscape" });
    expect(jumpsOf(a, b)).toEqual(["camera_profile"]);
  });
  it("never writes a style between two styles, and names it as a change", () => {
    const [x, y] = [{ "glow.style": 0, "vignette.style": 1, "glow.amount": 0 }, { "glow.style": 4, "vignette.style": 3, "glow.amount": 40 }];
    expect([0.25, 0.5].map((w) => blend(x, y, w))).toEqual([{ "glow.style": 0, "vignette.style": 1, "glow.amount": 10 }, { "glow.style": 4, "vignette.style": 3, "glow.amount": 20 }]);
    expect(jumpsOf(x, y)).toEqual(["glow.style", "vignette.style"]);
  });
  it("takes no hue from a wheel without colour, and a relative white balance in a straight line", () => {
    expect(blend({ "grading.shadows.hue": 0, "grading.shadows.sat": 0, temperature: -10 }, { "grading.shadows.hue": 200, "grading.shadows.sat": 40, temperature: 20 }, 0.25)).toEqual({ "grading.shadows.hue": 200, "grading.shadows.sat": 10, temperature: -2 });
  });
});
