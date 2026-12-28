// Colour range, depth range and brush masks inside a session (src/session/masks.ts; issue #190) against the
// simulated Lightroom, whose tonal render is grey on top and orange below (tests/helpers/lightroom-sim.ts).

import { describe, expect, it } from "vitest";
import { MASK_TABLE_KEY, type Correction } from "../src/params/index.js";
import { ID, SHORT, clean, client, fails, lr, manager, plugin, readLog, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

const begin = () => manager.begin({ max_passes: 4, intent_id: "test_plain", return_image: "none" });
const masks = (): Correction[] => (lr.settings[MASK_TABLE_KEY] ?? []) as Correction[];
const create = (args: Record<string, unknown>) => manager.createMask({ session_id: ID, rationale: "test", return_image: "none", kind: "linear", ...args });
const holder = (e: Correction | undefined): Record<string, unknown> => ((e?.["CorrectionMasks"] as Record<string, unknown>[])[0] as Record<string, Record<string, unknown>>)["CorrectionRangeMask"] as Record<string, unknown>;

describe("new mask kinds in a session", () => {
  it("refuses a colour range with a point only (no sample from the preview, Jim 2026-10-28), naming both ways to give the colour; nothing written", async () => {
    clean();
    await begin();
    const err = await fails(create({ kind: "color_range", point: { x: 0.5, y: 0.75 }, sliders: { "local.saturation": -20 } }));
    expect(err.code).toBe("INVALID_ARGUMENTS");
    expect(err.message).toMatch(/copy_sample_from/);
    expect(err.message).toMatch(/geometry\.sample/);
    expect(masks()).toEqual([]);
    const ok = await create({ kind: "color_range", point: { x: 0.5, y: 0.75 }, geometry: { sample: { l: 0.5, a: 0.8, b: 0.7 } } });
    expect(ok.json["pass"]).toBe("1/4"); // the refusal used no pass
    expect(lr.history.at(-1)).toBe(`AVG ${SHORT} pass 1/4 mask create`);
  });

  it("writes a given sample verbatim, and copies a colour range's sample with copy_sample_from (issue #210)", async () => {
    clean();
    await begin();
    const first = await create({ kind: "color_range", point: { x: 0.5, y: 0.25 }, geometry: { sample: { l: 0.522527, a: 0.888059, b: 0.758296 }, color_amount: 0.3 } });
    const id = (first.json["mask"] as { id: string }).id;
    expect(holder(masks()[0])["PointModels"]).toEqual(["0.522527 0.888059 0.758296 0.500000 0.250000 0"]);
    expect((first.json["mask"] as { geometry: unknown }).geometry).toMatchObject({ sample: { l: 0.522527, a: 0.888059, b: 0.758296 } });
    await create({ kind: "color_range", copy_sample_from: { mask_id: id }, sliders: { "local.exposure": 1 } });
    expect(holder(masks()[1])).toMatchObject({ PointModels: ["0.522527 0.888059 0.758296 0.500000 0.250000 0"], ColorAmount: 0.3 });
    const err = await fails(create({ kind: "color_range", copy_sample_from: { mask_id: "nope" } }));
    expect(err.code).toBe("MASK_NOT_FOUND");
  });

  it("takes a depth range out again on a photo without a depth map: DEPTH_MAP_MISSING, the pass not used", async () => {
    clean();
    await begin();
    const err = await fails(create({ kind: "depth_range", geometry: { depth_range: [0, 0.1, 0.3, 0.5] } }));
    expect(err.code).toBe("DEPTH_MAP_MISSING");
    expect(masks()).toEqual([]);
    expect(lr.history.slice(-2)).toEqual([`AVG ${SHORT} pass 1/4 mask create`, `AVG ${SHORT} pass 1/4 mask depth revert`]);
    const next = await create({ kind: "brush", geometry: { strokes: [{ points: [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.2 }] }] } });
    expect(next.json["pass"]).toBe("1/4");
  });

  /** Lightroom `version` filling the depth sample whether or not the photo has a depth map, as 16.0 does [upstream claim: Automaat PR #495]. */
  const fillsDepthSample = async (version: string): Promise<void> => {
    client.stop(); // a new hello carries the version
    lr.lrcVersion = version;
    client.start();
    await client.waitConnected(2000);
    const apply = plugin.handlers.get("apply_settings")!;
    plugin.handlers.set("apply_settings", (p, id) => {
      const table = (p["settings"] as Record<string, unknown>)[MASK_TABLE_KEY] as Correction[] | undefined;
      for (const e of table ?? []) if (holder(e)?.["DepthRange"] !== undefined) holder(e)["LuminanceDepthSampleInfo"] = "0 0.458420 0.143024";
      return apply(p, id);
    });
  };

  /** The render follows a depth range whose band reaches `distance`; null: the photo has no depth map. */
  const depthAt = (distance: number | null): void => {
    const real = plugin.handlers.get("export_preview")!;
    plugin.handlers.set("export_preview", async (p, id) => {
      const saved = lr.settings["Exposure2012"];
      for (const e of masks()) {
        const band = String(holder(e)?.["DepthRange"] ?? "2 2 2 2").split(" ").map(Number) as [number, number, number, number];
        if (distance !== null && band[0] <= distance && distance <= band[3]) lr.settings["Exposure2012"] = Number(saved) + 4 * Number(e["LocalExposure2012"]);
      }
      try {
        return await real(p, id);
      } finally {
        lr.settings["Exposure2012"] = saved;
      }
    });
  };
  const NEAR = { kind: "depth_range", geometry: { depth_range: [0, 0.1, 0.3, 0.5] }, sliders: { "local.exposure": 0.4 } };

  it("on Lightroom 16 takes a depth range out again that changes nothing over any distance, and names other masks (issue #361)", async () => {
    await fillsDepthSample("16.1");
    depthAt(null);
    clean();
    await begin();
    await create({ kind: "linear", geometry: { zero: { x: 0, y: 0 }, full: { x: 1, y: 1 } } });
    const before = structuredClone(masks());
    const err = await fails(create(NEAR));
    expect(err).toMatchObject({ code: "DEPTH_MAP_MISSING", message: expect.stringMatching(/neither darker nor brighter over every distance.*background or subject/) });
    expect(masks()).toEqual(before);
    expect(lr.history.slice(-4)).toEqual(["create", "depth test", "depth test", "depth revert"].map((n) => `AVG ${SHORT} pass 2/4 mask ${n}`));
    expect((await create({ kind: "radial", geometry: { left: 0.1, top: 0.1, right: 0.4, bottom: 0.4 } })).json["pass"]).toBe("2/4");
  });

  it("keeps a depth range that shows without a try, and one whose band is empty after it", async () => {
    await fillsDepthSample("16.1");
    depthAt(0.2);
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain", return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    expect((await create(NEAR)).json).toMatchObject({ pass: "1/4", history_names: [`AVG ${SHORT} pass 1/4 mask create`] });
    const far = await create({ ...NEAR, geometry: { depth_range: [0.6, 0.7, 0.9, 1] } });
    expect(far.json["history_names"]).toEqual(["create", "depth test", "create"].map((n) => `AVG ${SHORT} pass 2/4 mask ${n}`));
    expect(holder(masks()[1])["DepthRange"]).toBe("0.600000 0.700000 0.900000 1.000000");
    expect(masks()[1]!["LocalExposure2012"]).toBeCloseTo(0.1);
    expect(readLog().passes.map((p) => p.n)).toEqual([0, 1, 2]);
  });

  it("takes the mask out when the try itself fails, and leaves a change made in Lightroom alone", async () => {
    await fillsDepthSample("16.1");
    depthAt(null);
    clean();
    await begin();
    const real = plugin.handlers.get("export_preview")!;
    const testing = (): boolean => masks()[0]?.["LocalExposure2012"] === -1;
    plugin.handlers.set("export_preview", (p, id) => (testing() ? { ok: false, error: { code: "export_failed", message: "no", recoverable: true } } : real(p, id)));
    expect((await fails(create(NEAR))).code).toBe("EXPORT_FAILED");
    expect(masks()).toEqual([]);
    plugin.handlers.set("export_preview", async (p, id) => {
      if (testing()) masks()[0]!["CorrectionName"] = "mine";
      return real(p, id);
    });
    expect((await fails(create(NEAR))).code).toBe("MASKS_CHANGED");
    expect(masks()[0]!["CorrectionName"]).toBe("mine");
  });

  it("keeps a depth range on a photo so dark that only the brighter try shows (Greptile, PR #444)", async () => {
    await fillsDepthSample("16.1");
    depthAt(0.2);
    lr.settings["Exposure2012"] = -5;
    const real = plugin.handlers.get("export_preview")!;
    // Black stays black: what a darker mask shows is what the photo shows without it.
    plugin.handlers.set("export_preview", async (p, id) => {
      const mask = masks()[0];
      const saved = mask?.["LocalExposure2012"];
      if (mask && Number(saved) < 0) mask["LocalExposure2012"] = 0;
      try {
        return await real(p, id);
      } finally {
        if (mask) mask["LocalExposure2012"] = saved;
      }
    });
    await manager.begin({ max_passes: 4, intent_id: "test_plain", return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const far = await create({ ...NEAR, geometry: { depth_range: [0.6, 0.7, 0.9, 1] } });
    expect(far.json["history_names"]).toEqual(["create", "depth test", "depth test", "create"].map((n) => `AVG ${SHORT} pass 1/4 mask ${n}`));
    expect(masks()).toHaveLength(1);
  });

  it("leaves masks the user changed during the test write alone, and takes the test mask out when the last write is refused (Greptile, PR #444)", async () => {
    await fillsDepthSample("16.1");
    depthAt(0.2);
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain", return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const FAR = { ...NEAR, geometry: { depth_range: [0.6, 0.7, 0.9, 1] } };
    const real = plugin.handlers.get("apply_settings")!;
    let writes = 0;
    plugin.handlers.set("apply_settings", (p, id) => (++writes >= 3 && p["put_back"] !== true ? { ok: false, error: { code: "apply_failed", message: "the original is offline", recoverable: true } } : real(p, id)));
    expect((await fails(create(FAR))).message).toMatch(/offline/);
    expect(masks()).toEqual([]);
    expect(writes).toBe(4);
    writes = 0;
    plugin.handlers.set("apply_settings", (p, id) => (++writes >= 3 ? { ok: false, error: { code: "apply_failed", message: "the original is offline", recoverable: true } } : real(p, id)));
    expect((await fails(create(FAR))).message).toMatch(/could not be taken out again.*History/);
    lr.settings[MASK_TABLE_KEY] = [];
    writes = 0;
    plugin.handlers.set("apply_settings", async (p, id) => {
      const res = await real(p, id);
      if (++writes !== 2) return res;
      masks()[0]!["CorrectionName"] = "mine";
      return res === "silent" || !res.ok ? res : { ok: true, payload: { ...(res.payload as object), read_back: structuredClone(lr.settings) } };
    });
    expect((await fails(create(FAR))).code).toBe("MASKS_CHANGED");
    expect(masks()[0]!["CorrectionName"]).toBe("mine");
  });

  it.each([
    { checked: "15.6 and 16.1", args: { kind: "luminance", geometry: { lum_range: [0, 0.1, 0.3, 0.5] } } },
    { checked: "15.6", args: { kind: "color_range", point: { x: 0.5, y: 0.75 }, geometry: { sample: { l: 0.5, a: 0.8, b: 0.7 } } } },
  ])("on Lightroom 16.0 a $args.kind mask carries the general version warning only", async ({ checked, args }) => {
    await fillsDepthSample("16.0");
    clean();
    await begin();
    expect((await create(args)).json["warnings"]).toEqual([`Masks of this kind were checked in Lightroom Classic ${checked} only, and this is 16.0: look at the mask in Lightroom.`]);
  });
});
