// A region's even patch over a session (issue #420) and its max_delta_e guard (issue #421): src/session/patches.ts,
// regions.ts and guardrail.ts regionDrift, against the simulated Lightroom.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { MetricsDelta, RegionStats } from "../src/metrics/index.js";
import { PreviewService, choosePatches, measureAgain } from "../src/preview/index.js";
import { followGeometry, geometryOf } from "../src/session/patches.js";
import type { RegionState } from "../src/session/types.js";
import { ID, clean, client, lr, manager, newManager, readLog, tmp, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

const orange = { kind: "custom" as const, label: "orange", box: { x: 0.2, y: 0.55, w: 0.6, h: 0.4 } };
const warmer = { settings: { temperature: 400 }, rationale: "warmer", return_image: "none" as const };
const regionOf = (json: Record<string, unknown>) => (json["metrics"] as { regions: RegionStats[] }).regions[0]!;
const color = (json: Record<string, unknown>) => (json["delta_metrics"] as MetricsDelta).regions[0]!.delta_e_00.baseline!.color;
const colors = (json: Record<string, unknown>) => (json["colors"] as Array<Record<string, unknown>>)[0]!;
const begin = () => manager.begin({ max_passes: 6, intent_id: "test_plain" });

describe("a region's patch", () => {
  it("is chosen once and measured on every pass, and is in the log", async () => {
    clean();
    await begin();
    const set = (await manager.setRegions({ session_id: ID, regions: [orange] })).json;
    const patch = colors(set)["patch"];
    expect(patch).toBeTruthy();
    expect((set["regions"] as RegionStats[])[0]!.patch).toEqual(patch);
    for (let i = 0; i < 2; i++) expect(regionOf((await manager.step({ session_id: ID, ...warmer })).json).patch).toEqual(patch);
    expect(readLog().regions[0]).toMatchObject({ patches: { master: patch } });
    expect(readLog().regions[0]).not.toHaveProperty("max_delta_e");
  });

  it("says when the box is too small, and measures the whole box then", async () => {
    clean();
    await begin();
    const set = (await manager.setRegions({ session_id: ID, regions: [{ ...orange, box: { x: 0.5, y: 0.7, w: 0.004, h: 0.004 } }] })).json;
    expect(colors(set)["patch"]).toBeNull();
    expect(String(colors(set)["note"])).toContain("too small for an even patch");
    expect(regionOf((await manager.step({ session_id: ID, ...warmer })).json).patch).toBeNull();
    expect(readLog().regions[0]?.patches).toEqual({ master: null });
  });

  it("is chosen again after a lens correction change, and the drift so far still counts", async () => {
    // The even part of the box moves from its left to its right half; the colour is 10 levels redder than the baseline.
    const picture = async (evenLeft: boolean) =>
      sharp(Buffer.from(Uint8Array.from({ length: 200 * 200 * 3 }, (_, i) => {
        const x = Math.floor(i / 3) % 200;
        const y = Math.floor(i / 600);
        return x < 100 === evenLeft ? ([190, 120, 90][i % 3] as number) : (x + y) % 2 ? 230 : 20;
      })), { raw: { width: 200, height: 200, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
    const box = { x: 0, y: 0, w: 1, h: 1 };
    const old = (await choosePatches({ jpeg: await picture(true) }, [box]))[0]!.box;
    const jpeg = await picture(false);
    const metrics = await measureAgain({ jpeg }, [{ label: "r", box, patch: old }]);
    const seen = metrics.regions[0]!.lab;
    const region = { kind: "custom", label: "r", box, preserve: false, baselines: {}, lab_baselines: { master: { L: seen.L, a: seen.a - 5, b: seen.b } }, patches: { master: old } } as RegionState;
    const t = { id: "master" as const, patchGeometry: geometryOf({ "lens.profile_enable": 0 }) };
    const after = await followGeometry([region], t, null, { metrics, settings: { "lens.profile_enable": 1 }, preview: { jpeg } });
    const now = after.metrics.regions[0]!;
    expect(after.preview).toMatchObject({ metrics: after.metrics }); // lr_get_preview answers with it (Greptile, PR #453)
    expect(old.x).toBeLessThan(0.5);
    expect(now.patch!.x).toBeGreaterThanOrEqual(0.5);
    expect(region.patches.master).toEqual(now.patch);
    expect(region.lab_baselines.master!.a).toBeCloseTo(now.lab.a - 5, 1);
    expect(await followGeometry([region], t, after, after)).toBe(after); // nothing changed since
  });

  it("keeps the drift of earlier passes when the new patch happens to look like the baseline (Greptile, PR #450)", async () => {
    // Left drifted from the right's color; the picture after the switch is uneven on the left, so the patch goes to the right.
    const picture = (noise: number) => sharp(Buffer.from(Uint8Array.from({ length: 200 * 200 * 3 }, (_, i) => {
      const x = Math.floor(i / 3) % 200;
      return x < 100 ? [170, 110, 90][i % 3]! + ((x + Math.floor(i / 600)) % 2 ? noise : -noise) : [150, 120, 90][i % 3]!;
    })), { raw: { width: 200, height: 200, channels: 3 } }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
    const box = { x: 0, y: 0, w: 1, h: 1 };
    const [left, right] = [{ x: 0.2, y: 0.4, w: 0.1, h: 0.1 }, { x: 0.7, y: 0.4, w: 0.1, h: 0.1 }];
    const [jpeg, after] = [await picture(0), await picture(12)];
    const measured = (image: Buffer) => measureAgain({ jpeg: image }, [{ label: "r", box, patch: left }]);
    const metrics = await measured(jpeg);
    const base = (await measureAgain({ jpeg }, [{ label: "r", box, patch: right }])).regions[0]!.lab;
    const region = { kind: "custom", label: "r", box, preserve: false, baselines: {}, lab_baselines: { master: base }, patches: { master: left } } as RegionState;
    const t = { id: "master" as const, patchGeometry: geometryOf({ "lens.profile_enable": 0 }) };
    const drift = metrics.regions[0]!.lab.a - base.a;
    const now = (await followGeometry([region], t, { metrics, settings: { "lens.profile_enable": 0 }, preview: { jpeg } }, { metrics: await measured(after), settings: { "lens.profile_enable": 1 }, preview: { jpeg: after } })).metrics.regions[0]!;
    expect(now.patch!.x).toBeGreaterThanOrEqual(0.5);
    expect(drift).toBeGreaterThan(5);
    expect(now.lab.a - region.lab_baselines.master!.a).toBeGreaterThan(drift * 0.8);
  });
});

/**
 * A manager whose photo is even on one half of the box and streaky on the other; the lens profile swaps the halves, and the
 * temperature reddens the even half.
 */
const swapping = () => {
  const previews = new PreviewService(client, { previewDir: path.join(tmp, "previews") });
  return newManager({
    render: async (r) => {
      const p = await previews.render({ longEdge: r.longEdge, quality: r.quality, targetUuid: r.targetUuid });
      const evenLeft = lr.settings["LensProfileEnable"] !== 1;
      const red = Math.round((Number(lr.settings["Temperature"]) - 5000) / 50);
      const even = [150 + red, 120, 90];
      const jpeg = await sharp(Buffer.from(Uint8Array.from({ length: 200 * 200 * 3 }, (_, i) => {
        const x = Math.floor(i / 3) % 200;
        return x < 100 === evenLeft ? even[i % 3]! : (x + Math.floor(i / 600)) % 2 ? 60 : 20;
      })), { raw: { width: 200, height: 200, channels: 3 } }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
      return { ...p, jpeg, metrics: await measureAgain({ jpeg }, r.regions ?? []) };
    },
  });
};
const whole = { kind: "custom" as const, label: "skin", box: { x: 0, y: 0, w: 1, h: 1 }, max_delta_e: 3 };

describe("max_delta_e and a lens profile switch (Greptile, PR #431)", () => {
  const start = async () => {
    clean();
    Object.assign(lr.settings, { LensProfileEnable: 0, Temperature: 5000 });
    const m = swapping();
    await m.begin({ max_passes: 6, intent_id: "test_plain", return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    await m.setRegions({ session_id: ID, regions: [whole] });
    return (settings: Record<string, unknown>) => m.step({ session_id: ID, settings, rationale: "t", return_image: "none" });
  };

  it("keeps a pass that only moved the picture under the patch, and measures at the new spot", async () => {
    const step = await start();
    const old = readLog().regions[0]!.patches!.master!;
    const out = (await step({ "lens.profile_enable": 1 })).json;
    expect(out["undone"]).toBeUndefined();
    expect(regionOf(out).patch!.x).not.toBeCloseTo(old.x, 1);
    expect(color(out)).toBeLessThan(1);
    expect((out["delta_metrics"] as MetricsDelta).regions[0]!.delta_e_00.baseline!.color).toBeLessThan(1);
  });

  it("still undoes one that also changed the color, and then measures at the old spot again", async () => {
    const step = await start();
    const old = readLog().regions[0]!;
    const out = (await step({ "lens.profile_enable": 1, temperature: 1500 })).json;
    expect(out["undone"]).toMatchObject({ limit: "region" });
    expect(readLog().regions[0]).toMatchObject({ patches: old.patches, lab_baselines: old.lab_baselines });
    expect(regionOf(out).patch).toEqual(old.patches!.master);
  });

  it("does not hold a switch the user made in Lightroom against the next pass", async () => {
    const step = await start();
    lr.settings["LensProfileEnable"] = 1;
    expect((await step({ exposure: 0.05 })).json["undone"]).toBeUndefined();
  });
});

describe("max_delta_e", () => {
  it("undoes a pass whose colour goes past it, says which region and by how much, and keeps a smaller one", async () => {
    clean();
    await begin();
    await manager.setRegions({ session_id: ID, regions: [{ ...orange, max_delta_e: 20 }] });
    const small = color((await manager.step({ session_id: ID, ...warmer })).json);
    await manager.setRegions({ session_id: ID, regions: [{ ...orange, max_delta_e: small * 1.5 }] });
    const before = lr.settings["Temperature"];
    expect((await manager.step({ session_id: ID, settings: { temperature: 200 }, rationale: "a little", return_image: "none" })).json["undone"]).toBeUndefined();
    const kept = lr.settings["Temperature"];
    expect(kept).not.toBe(before);
    const out = (await manager.step({ session_id: ID, settings: { temperature: 1000 }, rationale: "a lot", return_image: "none" })).json;
    expect(out["undone"]).toMatchObject({ limit: "region" });
    expect(String((out["undone"] as { reason: string }).reason)).toMatch(/^region "orange" moved [\d.]+ in color .* over its max_delta_e of/);
    expect(lr.settings["Temperature"]).toBe(kept);
    expect(lr.history.at(-1)).toMatch(/region revert$/);
    expect(readLog().regions[0]?.max_delta_e).toBe(small * 1.5);
  });

  it("is not tripped by a +0.3 EV step, whose whole difference is over the limit", async () => {
    clean();
    await begin();
    await manager.setRegions({ session_id: ID, regions: [{ ...orange, max_delta_e: 1.5 }] });
    const out = (await manager.step({ session_id: ID, settings: { exposure: 0.3 }, rationale: "brighter", return_image: "none" })).json;
    expect(out["undone"]).toBeUndefined();
    expect((out["delta_metrics"] as MetricsDelta).regions[0]!.delta_e_00.baseline!.total).toBeGreaterThan(1.5);
  });

  it("guards each copy against its own colour in Variants mode", async () => {
    clean();
    await manager.begin({ max_passes: 4, intent_id: "test_variants", mode: "variants" });
    const id = readLog().session_id;
    await manager.step({ session_id: id, target: "A", ...warmer });
    await manager.setRegions({ session_id: id, regions: [{ ...orange, max_delta_e: 0.5 }] });
    expect(Object.keys(readLog().regions[0]?.patches ?? {})).toEqual(["A", "B", "C"]);
    const b = (await manager.step({ session_id: id, target: "B", ...warmer })).json;
    expect(b["undone"]).toMatchObject({ limit: "region" });
    const c = (await manager.step({ session_id: id, target: "C", settings: { "sharpening.amount": 5 }, rationale: "no colour", return_image: "none" })).json;
    expect(c["undone"]).toBeUndefined();
  });

  it("is carried to the next session by keep_regions", async () => {
    clean();
    const m = newManager({ newId: () => randomUUID() });
    const first = String((await m.begin({ max_passes: 4, intent_id: "test_plain" })).json["session_id"]);
    await m.setRegions({ session_id: first, regions: [{ ...orange, max_delta_e: 3 }] });
    await m.end({ session_id: first, outcome: "accept" });
    const again = (await m.begin({ max_passes: 4, intent_id: "test_plain", keep_regions: true })).json;
    expect(JSON.parse(readFileSync(String(again["log_path"]), "utf8"))).toMatchObject({ regions: [{ max_delta_e: 3 }] });
  });
});
