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

  it("on Lightroom 16.0 keeps a depth range but warns that the depth map cannot be checked, in the result and the log (issue #297)", async () => {
    await fillsDepthSample("16.0");
    clean();
    await begin();
    const out = await create({ kind: "depth_range", geometry: { depth_range: [0, 0.1, 0.3, 0.5] } });
    const warning = expect.stringMatching(/16\.0 LrC-AVG cannot tell whether this photo has a depth map.*selects nothing/);
    expect(out.json).toMatchObject({ pass: "1/4", warnings: [warning] });
    expect(masks()).toHaveLength(1);
    expect(readLog().passes.at(-1)).toMatchObject({ warnings: [warning] });
  });

  it("on Lightroom 15.6 a depth range with a depth sample has no warning", async () => {
    await fillsDepthSample("15.6");
    clean();
    await begin();
    expect((await create({ kind: "depth_range", geometry: { depth_range: [0, 0.1, 0.3, 0.5] } })).json["warnings"] ?? []).toEqual([]);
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
