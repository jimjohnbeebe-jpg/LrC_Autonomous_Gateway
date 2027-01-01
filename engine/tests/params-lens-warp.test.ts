import { describe, expect, it } from "vitest";
import { boxToRadial, cropFrame, photoPoint, radialToBox, toView, type CropFrame } from "../src/params/crop-frame.js";
import { brushFields } from "../src/params/mask-brush.js";
import { drawnFor, fitWarp, lensBends, shownAt, type LensWarp } from "../src/params/lens-warp.js";

/** About what Lightroom did to a Z8 raw (docs\reports\phase11\RESET-BRUSH.md "Observed"). */
const Z8: LensWarp = { a: 0.0545, b: -0.0455, c: 0, aspect: 1.5 };
const places = [0.06, 0.3, 0.5, 0.7, 0.94].flatMap((y) => [0.06, 0.4, 0.6, 0.94].map((x) => ({ x, y })));

describe("the lens warp", () => {
  it("finds where to draw for a place to show, and is fitted from measured pairs, a misread one left out", () => {
    for (const p of places) {
      const back = shownAt(Z8, drawnFor(Z8, p));
      expect(back.x).toBeCloseTo(p.x, 6);
      expect(back.y).toBeCloseTo(p.y, 6);
    }
    const pairs = places.map((drawn) => ({ drawn, shown: shownAt(Z8, drawn) }));
    pairs[3] = { drawn: places[3]!, shown: { x: 0.9, y: 0.1 } };
    const fit = fitWarp(pairs, 1.5);
    expect(fit.kept).toBe(places.length - 1);
    expect(fit.worst).toBeLessThan(0.0005);
    expect(shownAt(fit.warp, { x: 0.1, y: 0.2 }).x).toBeCloseTo(shownAt(Z8, { x: 0.1, y: 0.2 }).x, 3);
  });

  it("carries points and ovals through a crop and back", () => {
    const crop = cropFrame({ CropLeft: 0.03, CropTop: 0.01, CropRight: 0.95, CropBottom: 0.97, CropAngle: 2 }, { width: 1500, height: 1000 });
    for (const base of [crop, cropFrame({ orientation: "BC" }, null)]) {
      const f: CropFrame = { ...base, lens: Z8 };
      const p = { x: 0.2, y: 0.12 };
      const stored = photoPoint(f, p, "p");
      expect(Math.hypot(stored.x - photoPoint(base, p, "p").x, stored.y - photoPoint(base, p, "p").y)).toBeGreaterThan(0.005);
      expect(toView(f, stored).x).toBeCloseTo(p.x, 6);
      const box = { left: 0.1, top: 0.1, right: 0.3, bottom: 0.25 };
      const back = radialToBox(f, boxToRadial(f, box));
      for (const k of ["left", "top", "right", "bottom"] as const) expect(Math.abs(back[k] - box[k])).toBeLessThan(0.0025);
    }
  });

  it("keeps a brush line straight where it shows", () => {
    const f: CropFrame = { ...cropFrame({}, null), lens: Z8 };
    const fields = brushFields([{ points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }], radius: 0.02 }], f);
    const shown = JSON.stringify(fields).match(/d [\d.]+ [\d.]+/g)!.map((d) => toView(f, { x: Number(d.split(" ")[1]), y: Number(d.split(" ")[2]) }));
    expect(shown.length).toBeGreaterThan(50);
    for (const p of shown) expect(p.y).toBeCloseTo(0.1, 4);
  });

  it("knows which settings bend the picture", () => {
    expect([{}, { LensProfileEnable: 0 }, { LensProfileEnable: 1 }, { LensManualDistortionAmount: 5 }].map((x) => lensBends(x))).toEqual([false, false, true, true]);
  });
});
