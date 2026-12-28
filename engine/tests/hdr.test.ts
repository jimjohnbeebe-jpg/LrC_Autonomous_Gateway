// GitHub issue #360: lr_set_hdr (tools-hdr.ts, params\hdr.ts), the HDR keys of lr_set_develop_settings, and what a session says of a
// photo in HDR (session\hdr.ts), against the simulated Lightroom with a made-up HDR rendering (helpers\hdr-sim.ts).

import { beforeEach, describe, expect, it } from "vitest";
import { PANEL_DEFS } from "../src/mcp/defs-develop-panels.js";
import { setHdr, type SetHdrArgs } from "../src/mcp/tools-hdr.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { hdrOf, sdkPassthrough } from "../src/params/index.js";
import { HDR_OFF, useHdrSim } from "./helpers/hdr-sim.js";
import { clean, lr, map, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
let sim: ReturnType<typeof useHdrSim>;
beforeEach(() => {
  clean();
  sim = useHdrSim();
});

type Json = Record<string, unknown>;
const set = (a: Partial<SetHdrArgs>) => tools.call(setHdr, { uuids: [lr.uuid], max_renders: 12, ...a });
const photo = (out: ToolOutput) => (out.json["photos"] as Json[])[0]!;
const settings = () => lr.settings as Json;

describe("lr_set_hdr", () => {
  it("turns HDR on with one snapshot, and names the curves Lightroom added", async () => {
    const out = photo(await set({ active: true, limit: 3, sdr: { shadows: 20 } }));
    expect(out).toMatchObject({ status: "applied", hdr: { before: { active: false }, after: { active: true, limit: 3, sdr: { shadows: 20, whites: 0 } } } });
    expect(out["also_moved"]).toEqual(["ExtendedToneCurvePV2012", "ExtendedToneCurvePV2012Blue", "ExtendedToneCurvePV2012Green", "ExtendedToneCurvePV2012Red"]);
    expect(String(out["note"])).toContain("SDR version");
    expect((out["changed"] as Json)["hdr"]).toBeDefined();
    expect(sent("create_snapshot")).toHaveLength(0); // the plugin's own, one per photo
    expect(sent("set_develop_settings").map((p) => p["settings"])).toEqual([{ HDREditMode: 1 }]);
    expect(sent("apply_settings").map((p) => p["settings"])).toEqual([{ HDRMaxValue: 3, SDRShadows: 20 }]);
  });
  it("writes nothing when it is so already, and says why a limit is skipped while HDR is off", async () => {
    expect(photo(await set({ active: false }))).toMatchObject({ status: "unchanged" });
    expect(photo(await set({ limit: 2 }))).toMatchObject({ status: "skipped", reason: expect.stringContaining("HDR is off") });
    for (const k of Object.keys(HDR_OFF)) delete settings()[k];
    expect(photo(await set({ active: true }))).toMatchObject({ status: "skipped", reason: expect.stringContaining("no HDR switch") });
    expect(sent("set_develop_settings")).toHaveLength(0);
  });
  it("turns HDR off and says that the SDR sliders keep their values", async () => {
    await set({ active: true, sdr: { whites: -30 } });
    const out = photo(await set({ active: false }));
    expect(out).toMatchObject({ status: "applied", hdr: { after: { active: false, sdr: { whites: -30 } } }, note: expect.stringContaining("whites") });
    expect(settings()["ExtendedToneCurvePV2012"]).toBeUndefined();
  });
  it("puts the photo back when Lightroom does not take a value", async () => {
    sim.refuses.add("SDRWhites");
    const out = photo(await set({ active: true, sdr: { whites: 10 } }));
    expect(out).toMatchObject({ status: "failed", put_back: true, reason: expect.stringContaining("SDRWhites"), hdr: { after: { active: false } } });
    expect(settings()).toMatchObject(HDR_OFF);
  });
  it("says so when Lightroom does not turn HDR on, and goes on with the next photo", async () => {
    sim.refuses.add("HDREditMode");
    const other = sim.copy(1, { ProcessVersion: "6.7" });
    const out = await set({ uuids: [lr.uuid, other], active: true });
    expect(photo(out)).toMatchObject({ status: "failed", reason: expect.stringContaining("may not support HDR") });
    expect((out.json["failed"] as Json[])[0]).toMatchObject({ uuid: other });
  });
});

describe("match_sdr", () => {
  it("tunes the SDR version to the edit without HDR and leaves the best values", async () => {
    const out = await set({ active: true, match_sdr: true });
    const p = photo(out);
    const match = p["match"] as { difference: { before: number; after: number }; sdr: Json; renders: number };
    expect(p["status"]).toBe("applied");
    expect(match.difference.before).toBeGreaterThan(6);
    expect(match.difference.after).toBeLessThan(2.5);
    expect(match.renders).toBe(sim.renders.length);
    expect(match.renders).toBeLessThanOrEqual(12);
    expect((p["hdr"] as { after: { sdr: Json } }).after.sdr).toMatchObject(match.sdr);
    expect(settings()["SDRBrightness"]).toBe(match.sdr["brightness"]);
    expect(out.image).toBeInstanceOf(Buffer);
    expect(sent("set_develop_settings")).toHaveLength(1);
  });
  it("on a photo already in HDR, looks at it without HDR first and brings its HDR curve back", async () => {
    await set({ active: true });
    settings()["ExtendedToneCurvePV2012"] = [0, 0, 128, 150, 255, 255];
    const out = photo(await set({ match_sdr: true }));
    expect(out).toMatchObject({ status: "applied", also_moved: [], hdr: { before: { active: true }, after: { active: true } } });
    expect(settings()["ExtendedToneCurvePV2012"]).toEqual([0, 0, 128, 150, 255, 255]);
  });
  it("stops starting renders when the time is up, and keeps the best so far", async () => {
    let t = 0;
    const out = photo(await tools.call((ctx, a: SetHdrArgs) => setHdr(ctx, a, { now: () => (t += 10_000), ms: 30_000 }), { uuids: [lr.uuid], active: true, match_sdr: true, max_renders: 16 }));
    expect(out["match"]).toMatchObject({ stopped: expect.stringContaining("time") });
    const { before, after } = (out["match"] as { difference: { before: number; after: number } }).difference;
    expect(after).toBeLessThanOrEqual(before);
  });
  it("puts the photo back when a render fails halfway", async () => {
    const real = plugin.handlers.get("export_preview")!;
    let n = 0;
    plugin.handlers.set("export_preview", (p, id) => (++n > 3 ? { ok: false, error: { code: "export_failed", message: "no render", recoverable: false } } : real(p, id)));
    expect(photo(await set({ active: true, match_sdr: true }))).toMatchObject({ status: "failed", put_back: true });
    expect(settings()).toMatchObject(HDR_OFF);
  });
});

it("refuses arguments that do not go together", () => {
  const s = PANEL_DEFS.find((d) => d.name === "lr_set_hdr")!.schema;
  const ok = (a: Json) => s.safeParse({ uuids: ["A"], ...a }).success;
  expect([{ active: true }, { sdr: { blend: 5 } }, { active: true, match_sdr: true }].map(ok)).toEqual([true, true, true]);
  expect([{}, { active: false, limit: 2 }, { limit: 9 }, { sdr: { glow: 1 } }, { match_sdr: true, sdr: { blend: 5 } }, { uuids: ["A", "B"], match_sdr: true }].map(ok)).toEqual([false, false, false, false, false, false]);
});

it("checks the HDR keys of lr_set_develop_settings against their ranges", () => {
  const view = map.fromSdk(settings());
  const context = { processVersion: view.process_version, pipeline: view.pipeline };
  expect(sdkPassthrough(map, { HDREditMode: 1, HDRMaxValue: 8, SDRWhites: -100 }, context)).toMatchObject({ unranged: [], raw: ["HDREditMode", "HDRMaxValue", "SDRWhites"] });
  for (const bad of [{ HDREditMode: 2 }, { HDRMaxValue: 0 }, { SDRBlend: 101 }]) expect(() => sdkPassthrough(map, bad, context)).toThrow();
  expect(hdrOf({})).toBeNull();
});

describe("a session on a photo in HDR", () => {
  it("says that previews and metrics show the SDR version", async () => {
    await set({ active: true });
    const begun = await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    expect(begun.json["hdr"]).toContain("SDR version");
    const session_id = begun.json["session_id"] as string;
    expect((await tools.getPreview({ session_id })).json["hdr"]).toContain("SDR version");
    expect((await tools.getMetrics({ session_id })).json["hdr"]).toContain("SDR version");
  });
  it("starts the deltas and the region's limit anew when the user switches HDR", async () => {
    const session_id = (await tools.beginSession({ intent_id: "test_plain", return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } })).json["session_id"] as string;
    await tools.setRegions({ session_id, regions: [{ kind: "custom", label: "band", box: { x: 0.6, y: 0.6, w: 0.3, h: 0.3 }, preserve: true, max_delta_e: 1 }] });
    settings()["HDREditMode"] = 1;
    for (const [plain, extended] of [["ToneCurvePV2012", "ExtendedToneCurvePV2012"], ["ToneCurvePV2012Red", "ExtendedToneCurvePV2012Red"], ["ToneCurvePV2012Green", "ExtendedToneCurvePV2012Green"], ["ToneCurvePV2012Blue", "ExtendedToneCurvePV2012Blue"]] as const) settings()[extended] = structuredClone(settings()[plain]);
    const step = (await tools.step({ session_id, settings: { contrast: 5 }, rationale: "test", return_image: "none" })).json;
    expect(step["hdr_switched"]).toContain("turned on");
    expect(step["undone"]).toBeUndefined();
    expect(Math.abs((step["delta_metrics"] as { luma_mean: number }).luma_mean)).toBeLessThan(0.5);
    const next = (await tools.step({ session_id, settings: { contrast: 5 }, rationale: "test", return_image: "none" })).json;
    expect(next["hdr_switched"]).toBeUndefined();
  });
  it("does not hold the curves for the user's when HDR was switched, and still sees a slider moved with it (issue #379)", async () => {
    const session_id = (await tools.beginSession({ intent_id: "test_plain", return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } })).json["session_id"] as string;
    const curve = [0, 0, 128, 140, 255, 255];
    Object.assign(settings(), { HDREditMode: 1, Contrast2012: 12 });
    for (const c of ["", "Red", "Green", "Blue"]) settings()[`ExtendedToneCurvePV2012${c}`] = [...curve];
    const step = (await tools.step({ session_id, settings: { "tone_curve.master": [0, 0, 128, 130, 255, 255] }, rationale: "test", return_image: "none" })).json;
    expect((step["user_moves"] as Json[]).map((m) => m["name"])).toEqual(["contrast"]);
    expect(step["refused"]).toEqual([]);
  });
});
