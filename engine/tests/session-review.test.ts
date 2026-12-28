// lr_review_renders (src/session/review.ts, renders.ts) and lr_step from_passes (mix.ts), GitHub issue #407, against the
// simulated Lightroom: pictures and labels that match the log, no Lightroom call, crops, the memory limit, and a mix.

import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { loadDefaultParamMap, CAMERA_PROFILE_PARAM } from "../src/params/index.js";
import { mixGroupOf, planMix } from "../src/session/mix.js";
import { RENDERS_LIMIT_BYTES, RenderStore } from "../src/session/renders.js";
import { throughCrops } from "../src/session/review.js";
import { ID, clean, fails, lr, manager, newManager, plugin, readLog, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

type Version = { n: number; label: string; target: string; pass: number | "original"; preview_hash: string; undone?: { reason: string }; region_px?: { width: number; height: number } };
const begin = (extra: Record<string, unknown> = {}) => manager.begin({ max_passes: 6, intent_id: "test_plain", return_image: "none", ...extra });
const step = (settings: Record<string, unknown>, extra: Record<string, unknown> = {}) => manager.step({ session_id: ID, settings, rationale: "test", return_image: "none", ...extra });
const mix = (from_passes: NonNullable<Parameters<typeof manager.step>[0]["from_passes"]>, extra: Record<string, unknown> = {}) =>
  manager.step({ session_id: ID, from_passes, rationale: "mix", return_image: "none", ...extra });
const versions = (json: Record<string, unknown>) => json["versions"] as Version[];

describe("lr_review_renders (issue #407)", () => {
  it("shows the original and every pass with the log's hashes, and calls nothing in Lightroom", async () => {
    clean();
    await begin();
    await step({ exposure: 0.3 });
    await step({ contrast: 10 });
    const sent = (): string[] => plugin.received.map((r) => r.name).filter((n) => n !== "ping"); // the heartbeat may tick meanwhile
    const calls = sent();
    const out = await manager.review({});
    expect(sent()).toEqual(calls);
    expect(versions(out.json).map((v) => v.label)).toEqual(["original", "pass 0", "pass 1", "pass 2"]);
    expect(versions(out.json).slice(1).map((v) => v.preview_hash)).toEqual(readLog().passes.map((p) => p.preview_hash));
    expect(out.json["missing"]).toBeUndefined();
    expect((await sharp(out.image).metadata()).format).toBe("jpeg");
  });

  it("answers after the session ended, until the next begins, and names what it cannot show", async () => {
    clean();
    await begin();
    await step({ exposure: 0.3 });
    await manager.end({ session_id: ID, outcome: "accept" });
    const out = await manager.review({ session_id: ID, versions: [{ pass: 1 }, { pass: 7 }, { pass: "latest" }] });
    expect(out.json).toMatchObject({ session_open: false, missing: [{ target: "master", pass: 7, reason: "the edit has no such pass" }] });
    expect(versions(out.json).map((v) => v.pass)).toEqual([1]); // "latest" is pass 1 again
    expect(await fails(manager.review({ versions: [{ pass: 7 }] }))).toMatchObject({ code: "INVALID_ARGUMENTS" });
    expect(await fails(manager.review({ session_id: "another" }))).toMatchObject({ code: "SESSION_NOT_ACTIVE" });
    expect(await fails(newManager().review({}))).toMatchObject({ code: "SESSION_NOT_ACTIVE" }); // an engine restart
  });

  it("marks a pass that was undone", async () => {
    clean();
    await begin();
    await manager.setRegions({ session_id: ID, regions: [{ kind: "skin", label: "face", box: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, preserve: true }] });
    expect((await step({ temperature: 1500, tint: 30 })).json["undone"]).toBeDefined();
    const shown = versions((await manager.review({ versions: [{ pass: 1 }] })).json)[0];
    expect(shown).toMatchObject({ label: "pass 1 (undone)", undone: { reason: expect.any(String) } });
  });

  it("follows a box back through a crop, and marks the cropped versions", async () => {
    clean();
    await begin();
    await manager.crop({ session_id: ID, rationale: "crop", return_image: "none", box: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } });
    const out = await manager.review({ region: { x: 0, y: 0, w: 1, h: 1 } });
    const shown = versions(out.json);
    expect(shown.map((v) => v.label)).toEqual(["original", "pass 0", "pass 1 (cropped)"]);
    // The whole cropped photo is the lower right quarter of the versions before it (the sim's render has one size, crop or not).
    const [before, , after] = shown.map((v) => v.region_px!);
    expect(before!.width / after!.width).toBeCloseTo(0.5, 1);
  });

  it("after a revert, a box is in the photo as it was put back (Greptile, PR #437)", async () => {
    clean();
    await begin();
    await manager.crop({ session_id: ID, rationale: "crop", return_image: "none", box: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } });
    await manager.end({ session_id: ID, outcome: "revert" });
    const out = await manager.review({ region: { x: 0, y: 0, w: 0.4, h: 0.4 } });
    expect(versions(out.json).map((v) => v.label)).toEqual(["original", "pass 0"]);
    expect(out.json["missing"]).toMatchObject([{ pass: 1, reason: "the box lies outside this version's crop" }]);
  });

  it("Variants mode: passes of different copies in one sheet", async () => {
    clean();
    await begin({ intent_id: "test_variants", mode: "variants", variant_count: 2 });
    const out = await manager.review({ versions: [{ target: "master", pass: "original" }, { target: "A", pass: 0 }, { target: "B", pass: 0 }] });
    expect(versions(out.json).map((v) => v.label)).toEqual(["master original", "A pass 0", "B pass 0"]);
    expect(out.json["available"]).toEqual([{ target: "master", passes: ["original"] }, { target: "A", passes: ["original", 0] }, { target: "B", passes: ["original", 0] }]);
  });

  it("answers while a step is running", async () => {
    clean();
    const m = newManager({ newId: () => randomUUID() });
    const { session_id } = (await m.begin({ intent_id: "test_plain", return_image: "none" })).json as { session_id: string };
    const running = m.step({ session_id, settings: { exposure: 0.1 }, rationale: "t", return_image: "none" });
    expect(versions((await m.review({})).json).map((v) => v.pass)).toEqual(["original", 0]);
    await running;
  });
});

describe("RenderStore (issue #407)", () => {
  const render = (bytes: number) => ({ jpeg: Buffer.alloc(bytes), hash: "h", width: 1, height: 1 });

  it("keeps 16 passes on three copies at 1 MB a render", () => {
    const store = new RenderStore();
    for (const t of ["A", "B", "C"] as const) for (const p of ["original" as const, ...Array.from({ length: 17 }, (_, i) => i)]) store.keep(t, p, render(1024 * 1024));
    expect(store.of("A")).toHaveLength(18);
    expect(store.bytes()).toBeLessThanOrEqual(RENDERS_LIMIT_BYTES);
  });

  it("lets the oldest passes go over the limit, never an original, and says so", () => {
    const store = new RenderStore(300);
    for (const p of ["original" as const, 0, 1, 2]) store.keep("master", p, render(100));
    expect(store.of("master").map((k) => k.pass)).toEqual(["original", 1, 2]);
    expect([store.wasDropped("master", 0), store.wasDropped("master", 1)]).toEqual([true, false]);
  });
});

describe("throughCrops (issue #407)", () => {
  const full = { box: { x: 0, y: 0, w: 1, h: 1 }, angle: 0, aspect: 1.5 };
  it("maps through a plain and a turned crop, and is null outside", () => {
    const quarter = { box: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, angle: 0, aspect: 1.5 };
    expect(throughCrops({ x: 0, y: 0, w: 0.5, h: 0.5 }, quarter, full)).toEqual({ x: 0.5, y: 0.5, w: 0.25, h: 0.25 });
    expect(throughCrops({ x: 0, y: 0, w: 0.4, h: 0.4 }, full, quarter)).toBeNull();
    const turned = { box: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, angle: 90, aspect: 1.5 };
    // Turned a quarter about the centre, the right half of the crop is the lower half of the photo's middle (y down).
    const b = throughCrops({ x: 0.5, y: 0, w: 0.5, h: 1 }, turned, full)!;
    expect([b.x, b.y, b.w, b.h].map((v) => Math.round(v * 1000) / 1000)).toEqual([0.3, 0.5, 0.4, 0.45]);
  });
});

describe("lr_step from_passes (issue #407)", () => {
  it("takes the color of one pass and the tone of another, as one pass", async () => {
    clean();
    await begin();
    await step({ saturation: 20, exposure: 0.2 }); // pass 1
    await step({ saturation: -10, exposure: 0.2, vibrance: 5 }); // pass 2
    await step({ exposure: -0.3, "sharpening.amount": 10 }); // pass 3
    const at = (n: number) => readLog().passes.find((p) => p.n === n)!.settings_after;
    const before = lr.history.length;
    const out = await mix([{ pass: 1, take: ["color"] }, { pass: 2, take: ["tone"] }]);
    expect(lr.history.slice(before)).toEqual(["AVG abcdef pass 4/6"]);
    expect(out.json).toMatchObject({ pass: "4/6", clamped: [], mixed_from: [{ target: "master", pass: 1, take: ["color"] }, { target: "master", pass: 2, take: ["tone"] }] });
    const now = at(4);
    expect([now["saturation"], now["vibrance"], now["exposure"], now["sharpening.amount"]]).toEqual([at(1)["saturation"], at(1)["vibrance"], at(2)["exposure"], at(3)["sharpening.amount"]]);
    expect(out.json["not_mixed"]).toBeUndefined();
    expect(readLog().passes.at(-1)!.requested).toEqual({ from_passes: [{ pass: 1, take: ["color"] }, { pass: 2, take: ["tone"] }] });
  });

  it("leaves a slider the user moved meanwhile where they put it (issue #379)", async () => {
    clean();
    await begin();
    await step({ exposure: 0.2, contrast: 10 }); // pass 1
    await step({ exposure: -0.1, contrast: -5 }); // pass 2
    lr.settings["Exposure2012"] = 0.7;
    const out = await mix([{ pass: 1, take: ["tone"] }]);
    expect(out.json["user_moves"]).toMatchObject([{ name: "exposure", after: 0.7 }]);
    expect(out.json["refused"]).toMatchObject([{ name: "exposure", by: "user" }]);
    expect([lr.settings["Exposure2012"], lr.settings["Contrast2012"]]).toEqual([0.7, readLog().passes.find((p) => p.n === 1)!.settings_after["contrast"]]);
  });

  it("goes back past the per-pass maxima, to the original too, and says the crop stays", async () => {
    clean();
    await begin();
    for (const _ of [1, 2, 3]) await step({ saturation: 30 });
    await manager.crop({ session_id: ID, rationale: "crop", return_image: "none", angle: 2 });
    const out = await mix([{ pass: "original", take: ["color"] }]);
    expect(lr.settings["Saturation"]).toBe(0);
    expect(out.json["not_mixed"]).toContain("crop");
  });

  it("refuses an unknown pass, a part taken twice, both or neither argument, and a mix that changes nothing", async () => {
    clean();
    await begin();
    const writes = lr.history.length;
    const code = async (p: Promise<unknown>) => (await fails(p as never)).code;
    expect(await code(mix([{ pass: 4, take: ["color"] }]))).toBe("INVALID_ARGUMENTS");
    expect(await code(mix([{ pass: 0, take: ["color"] }, { pass: "original", take: ["color"] }]))).toBe("INVALID_ARGUMENTS");
    expect(await code(mix([{ pass: 0, take: ["color"] }], { settings: { exposure: 1 } }))).toBe("INVALID_ARGUMENTS");
    expect(await code(manager.step({ session_id: ID, rationale: "t" }))).toBe("INVALID_ARGUMENTS");
    expect(await code(mix([{ pass: 0, take: ["color", "tone"] }]))).toBe("NO_CHANGE");
    expect(lr.history.length).toBe(writes);
  });

  it("may follow a converged pass, and the edit then goes on", async () => {
    clean();
    await begin();
    await step({ exposure: 0.4 });
    await step({ exposure: -0.4 });
    expect((await step({ exposure: 0.01 })).json["converged_by_metrics"]).toBe(true);
    expect(await fails(step({ exposure: 0.1 }))).toMatchObject({ code: "CONVERGED" });
    const out = await mix([{ pass: 1, take: ["tone"] }]);
    expect(out.json).toMatchObject({ pass: "4/6", converged_by_metrics: false, passes_left: 2 });
    expect((await step({ contrast: 5 })).json).toMatchObject({ pass: "5/6" });
  });

  it("Variants mode: a copy takes a part of another copy", async () => {
    clean();
    await begin({ intent_id: "test_variants", mode: "variants", variant_count: 2 });
    const out = await mix([{ target: "B", pass: 0, take: ["tone"] }], { target: "A" });
    expect(out.json).toMatchObject({ target: "A", mixed_from: [{ target: "B", pass: 0 }] });
    const [a, b] = ["SIM-COPY-1", "SIM-COPY-2"].map((u) => lr.copies.get(u)!.settings["Contrast2012"]);
    expect(a).toBe(b);
    // The master has no pass of its own; its original is the photo as the edit began (Greptile, PR #437).
    await step({ saturation: 20 }, { target: "B" });
    const original = planMix([{ target: "master", pass: "original", take: ["color"] }], readLog().passes, "A", { saturation: 20 }, { saturation: 3 });
    expect(original.plan.changes).toMatchObject([{ name: "saturation", after: 3 }]);
  });

  it("refuses the color of a pass whose profile it cannot write back (Greptile, PR #437)", () => {
    const custom = { n: 1, target: "master", settings_after: { saturation: 5 }, guardrail_actions: [] } as never;
    const plan = (take: "color" | "tone", now: Record<string, string>) => planMix([{ pass: 1, take: [take] }], [custom], "master", { ...now, saturation: 0 });
    expect(() => plan("color", { [CAMERA_PROFILE_PARAM]: "Adobe Color" })).toThrow(/custom one/);
    expect(plan("color", {}).plan.changes).toMatchObject([{ name: "saturation", after: 5 }]);
    expect(plan("tone", { [CAMERA_PROFILE_PARAM]: "Adobe Color" }).plan.changes).toEqual([]);
  });

  it("has a part for every setting, and writes the profile first", () => {
    const map = loadDefaultParamMap();
    expect(map.names().filter((n) => mixGroupOf(n) === null)).toEqual([]);
    expect(mixGroupOf("tone_curve.red")).toBe("color");
    expect(mixGroupOf("tone_curve.master")).toBe("tone");
    const entry = { n: 0, target: "master", settings_after: { saturation: 5, [CAMERA_PROFILE_PARAM]: "Adobe Color" }, guardrail_actions: [] };
    const { plan } = planMix([{ pass: 0, take: ["color"] }], [entry as never], "master", { [CAMERA_PROFILE_PARAM]: "Adobe Monochrome" });
    expect(plan.changes.map((c) => c.name)).toEqual([CAMERA_PROFILE_PARAM, "saturation"]);
  });
});
