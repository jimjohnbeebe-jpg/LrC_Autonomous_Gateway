// Masks placed through a lens correction (src/session/lens-check.ts), against a sim whose render shows each dab where a
// lens like the Z8's would (docs\reports\phase11\RESET-BRUSH.md "Observed").

import { writeFileSync } from "node:fs";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { MASK_TABLE_KEY, type Correction } from "../src/params/index.js";
import { drawnFor, shownAt, type LensWarp } from "../src/params/lens-warp.js";
import type { FakeHandler } from "./helpers/fake-plugin.js";
import { captureTable } from "./helpers/lightroom-sim-masks.js";
import { ID, clean, fails, lr, newManager, plugin, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

const WARP: LensWarp = { a: 0.0545, b: -0.0455, c: 0, aspect: 1.5 };
const masks = (): Correction[] => (lr.settings[MASK_TABLE_KEY] ?? []) as Correction[];
const dabsOf = (e: Correction): Array<{ x: number; y: number }> =>
  JSON.stringify(e).match(/d [\d.]+ [\d.]+/g)!.map((d) => ({ x: Number(d.split(" ")[1]), y: Number(d.split(" ")[2]) }));

/** The grey render, with the lens check's dabs as discs at their warped places (`drawn` false: a Lightroom that shows none). */
function drawMasks(drawn = true): void {
  const real = plugin.handlers.get("export_preview") as FakeHandler;
  plugin.handlers.set("export_preview", async (p, id) => {
    const reply = (await real(p, id)) as { payload: { path: string } };
    const file = reply.payload.path;
    const { width, height } = await sharp(file).metadata();
    const discs = masks().filter((e) => JSON.stringify(e).includes("lens check")).flatMap((e) => dabsOf(e).map((d) => ({ at: shownAt(WARP, d), up: Number((e as Record<string, unknown>)["LocalExposure2012"]) > 0 })));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="rgb(70,70,70)"/>${drawn ? discs.map((d) => `<circle cx="${d.at.x * width!}" cy="${d.at.y * height!}" r="${width! * 0.012}" fill="${d.up ? "white" : "black"}"/>`).join("") : ""}</svg>`;
    writeFileSync(file, await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer());
    return reply as never;
  });
}

const brush = { session_id: ID, rationale: "test", return_image: "none" as const, kind: "brush", sliders: { "local.exposure": 0.3 }, geometry: { strokes: [{ points: [{ x: 0.1, y: 0.1 }], radius: 0.02 }] } };
const begin = async () => {
  clean();
  lr.settings["LensProfileEnable"] = 1;
  const m = newManager({ lensCheck: true });
  await m.begin({ max_passes: 4, intent_id: "test_plain", return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
  return m;
};

describe("masks on a photo with a lens correction", () => {
  it("measures the lens once, puts the stroke where it will show, and lists it at the place asked for", async () => {
    drawMasks();
    const m = await begin();
    const out = await m.createMask(brush);
    expect(JSON.stringify(out.json["warnings"] ?? [])).not.toContain("lens correction");
    expect((out.json["history_names"] as string[]).filter((h) => h.includes("lens check"))).toHaveLength(2);
    expect(masks()).toHaveLength(1);
    const want = drawnFor(WARP, { x: 0.1, y: 0.1 });
    const [stored] = dabsOf(masks()[0]!);
    expect(Math.hypot(stored!.x - want.x, stored!.y - want.y)).toBeLessThan(0.001);
    expect(Math.hypot(stored!.x - 0.1, stored!.y - 0.1)).toBeGreaterThan(0.01);
    const before = lr.history.length;
    const second = await m.createMask({ ...brush, kind: "radial", geometry: { left: 0.1, top: 0.1, right: 0.2, bottom: 0.2 } as never });
    expect(lr.history.length).toBe(before + 1);
    const g = (second.json["mask"] as { geometry: { left: number; top: number } }).geometry;
    expect(Math.abs(g.left - 0.1) + Math.abs(g.top - 0.1)).toBeLessThan(0.003);
  });

  it("keeps a mask the user makes while the dabs are measured, and stops the pass", async () => {
    drawMasks();
    lr.settings["LensManualDistortionAmount"] = 7; // not measured yet
    const m = await begin();
    const own = structuredClone(captureTable[0]!) as Correction;
    const real = plugin.handlers.get("export_preview") as FakeHandler;
    plugin.handlers.set("export_preview", async (p, id) => {
      const reply = await real(p, id);
      if (JSON.stringify(masks()).includes("lens check")) (lr.settings[MASK_TABLE_KEY] as Correction[]).push(own);
      return reply;
    });
    expect((await fails(m.createMask(brush))).code).toBe("MASKS_CHANGED");
    expect(masks()).toHaveLength(1);
    expect(JSON.stringify(masks())).not.toContain("lens check");
  });

  it("corrects nothing and says so when the dabs do not show", async () => {
    drawMasks(false);
    lr.settings["LensManualDistortionAmount"] = 3; // another state than the test before
    const m = await begin();
    const out = await m.createMask(brush);
    expect(JSON.stringify(out.json["warnings"])).toContain("0 of 24 test dabs");
    expect(dabsOf(masks()[0]!)[0]).toEqual({ x: 0.1, y: 0.1 });
    expect(masks()).toHaveLength(1);
  });
});
