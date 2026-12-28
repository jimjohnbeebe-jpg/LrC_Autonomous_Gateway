// The colour drift each pass reports for every region (issue #396): src/session/regions.ts labBaselines, step.ts and
// masks.ts, against the simulated Lightroom: preserved or not, per copy in Variants mode, after a crop, and in the log.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sessionLogSchema } from "../src/log/index.js";
import type { MetricsDelta, RegionStats } from "../src/metrics/index.js";
import { deltaE00 } from "../src/metrics/delta-e.js";
import { ID, clean, logFile, manager, readLog, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

const orange = { kind: "custom" as const, label: "orange", box: { x: 0, y: 0.5, w: 1, h: 0.5 } };
const drift = (json: Record<string, unknown>) => (json["delta_metrics"] as MetricsDelta).regions[0]?.delta_e_00;
const labOf = (json: Record<string, unknown>) => (json["metrics"] as { regions: RegionStats[] }).regions[0]!.lab;
const warmer = { settings: { temperature: 400 }, rationale: "warmer", return_image: "none" as const };

describe("region colour drift", () => {
  it("reports each pass against the photo before it and against the baseline, without preserve, and undoes nothing", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain" });
    const set = await manager.setRegions({ session_id: ID, regions: [orange] });
    const start = (set.json["regions"] as RegionStats[])[0]!.lab;
    expect(set.json["preserved"]).toEqual([]);
    const one = (await manager.step({ session_id: ID, ...warmer })).json;
    expect(drift(one)).toEqual({ pass: deltaE00(start, labOf(one)), baseline: deltaE00(start, labOf(one)) });
    const two = (await manager.step({ session_id: ID, ...warmer })).json;
    expect(drift(two)).toEqual({ pass: deltaE00(labOf(one), labOf(two)), baseline: deltaE00(start, labOf(two)) });
    expect(drift(two)!.pass.color).toBeGreaterThan(0);
    expect(drift(two)!.baseline!.color).toBeGreaterThan(drift(two)!.pass.color);
    expect(two["undone"]).toBeUndefined();
    const log = readLog();
    expect(log.regions[0]).toMatchObject({ preserve: false, baselines: {}, lab_baselines: { master: start } });
    expect(log.passes.at(-1)?.delta_metrics?.regions[0]?.delta_e_00).toEqual(drift(two));
  });

  it("reports a mask pass's drift too: the sim's mask moves nothing, so 0 from the pass before and the step's from the baseline", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain" });
    await manager.setRegions({ session_id: ID, regions: [orange] });
    const stepped = drift((await manager.step({ session_id: ID, ...warmer })).json);
    const out = await manager.createMask({ session_id: ID, kind: "linear", name: "m", geometry: { zero: { x: 0.5, y: 0.67 }, full: { x: 0.5, y: 0.9 } }, sliders: { "local.exposure": 1 }, rationale: "r", return_image: "none" });
    expect(stepped!.baseline!.color).toBeGreaterThan(0);
    expect(drift(out.json)).toEqual({ pass: { total: 0, color: 0 }, baseline: stepped!.baseline });
  });

  it("keeps a baseline per copy in Variants mode, for a region that is not preserved", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_variants", mode: "variants" });
    const id = readLog().session_id;
    // The first copy looks different when the regions are set.
    await manager.step({ session_id: id, target: "A", ...warmer });
    await manager.setRegions({ session_id: id, regions: [orange] });
    const labs = readLog().regions[0]?.lab_baselines;
    expect(Object.keys(labs ?? {})).toEqual(["A", "B", "C"]);
    expect(labs?.["A"]).not.toEqual(labs?.["B"]);
    const b = (await manager.step({ session_id: id, target: "B", ...warmer })).json;
    expect(drift(b)?.baseline).toEqual(deltaE00(labs!["B"]!, labOf(b)));
  });

  it("starts again after a crop: no region, then a new baseline on the cropped photo", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain" });
    await manager.setRegions({ session_id: ID, regions: [orange] });
    const cropped = await manager.crop({ session_id: ID, box: { x: 0, y: 0, w: 0.5, h: 0.5 }, rationale: "crop" });
    expect(cropped.json["regions_cleared"]).toEqual(["orange"]);
    expect((cropped.json["delta_metrics"] as MetricsDelta).regions).toEqual([]);
    const set = await manager.setRegions({ session_id: ID, regions: [orange] });
    expect(readLog().regions[0]?.lab_baselines?.master).toEqual((set.json["regions"] as RegionStats[])[0]!.lab);
  });

  it("reads 0 from the pass before when a pass was undone, and has only `pass` in a probe (lr_help says both)", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain" });
    await manager.setRegions({ session_id: ID, regions: [{ ...orange, preserve: true }] });
    const probed = (await manager.probe({ session_id: ID, sliders: ["temperature"] })).json["results"] as Array<Record<string, unknown>>;
    expect(Object.keys(drift(probed[0]!)!)).toEqual(["pass"]);
    expect(drift(probed[0]!)!.pass.color).toBeGreaterThan(0);
    const out = (await manager.step({ session_id: ID, settings: { saturation: -40 }, rationale: "muted", return_image: "none" })).json;
    expect(out["undone"]).toMatchObject({ limit: "region" });
    expect(drift(out)!.pass).toEqual({ total: 0, color: 0 });
  });

  it("still reads a log written before it", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_plain" });
    await manager.setRegions({ session_id: ID, regions: [{ ...orange, preserve: true }] });
    await manager.step({ session_id: ID, ...warmer });
    const added = new Set(["lab", "lab_baselines", "delta_e_00", "patch", "patches"]);
    const text = readFileSync(logFile(), "utf8");
    const old: unknown = JSON.parse(text, (key, value: unknown) => (added.has(key) ? undefined : value));
    for (const key of added) {
      expect(text).toContain(`"${key}"`);
      expect(JSON.stringify(old)).not.toContain(`"${key}"`);
    }
    expect(sessionLogSchema.parse(old)).toEqual(old);
  });
});
