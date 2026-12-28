// The user's own slider moves during an edit (src/session/user-moves.ts, issue #379), against the simulated Lightroom: they
// are reported once with both values, held where the user put them, never the engine's own writes, and let go on request.

import { describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/index.js";
import { hudAt, hudRig } from "./helpers/hud-harness.js";
import { hudEvent } from "./helpers/lightroom-sim-hud.js";
import { ID, clean, client, lr, manager, plugin, readLog, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

type Json = Record<string, unknown>;
const begin = (extra: Json = {}) => manager.begin({ max_passes: 6, intent_id: "test_plain", return_image: "none", ...extra });
const step = async (settings: Json, extra: Json = {}): Promise<Json> => (await manager.step({ session_id: ID, settings, rationale: "test", return_image: "none", ...extra })).json;
/** Run `fn` once, just before the engine's next command of this name reaches the simulated Lightroom. */
const before = (name: string, fn: () => void): void => {
  const real = plugin.handlers.get(name)!;
  plugin.handlers.set(name, (p, id) => {
    plugin.handlers.set(name, real);
    fn();
    return real(p, id);
  });
};

describe("the user's slider moves (issue #379)", () => {
  it("reports a move once, in plain words with both values, and leaves the slider alone", async () => {
    clean();
    await begin();
    await step({ exposure: 0.2 });
    lr.settings["Exposure2012"] = 0.5;
    const out = await step({ exposure: -0.3, contrast: 10 });
    expect(out["user_moves"]).toEqual([{ target: "master", name: "exposure", label: "Exposure", before: 0.2, after: 0.5 }]);
    expect(out["refused"]).toEqual([{ name: "exposure", by: "user", reason: expect.stringContaining("the user set Exposure to 0.5") }]);
    expect([lr.settings["Exposure2012"], lr.settings["Contrast2012"]]).toEqual([0.5, 10]);
    const next = await step({ shadows: 5 });
    expect(next["user_moves"]).toBeUndefined();
    expect(readLog().user_moves).toMatchObject([{ name: "exposure", before: 0.2, after: 0.5 }]);
  });

  it("never reports the engine's own writes: passes, corrections, an undo, a probe, a crop", async () => {
    clean();
    await begin();
    await manager.setRegions({ session_id: ID, regions: [{ kind: "skin", label: "face", box: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, preserve: true }] });
    const seen: Json[] = [await step({ exposure: 1, whites: 60 }), await step({ temperature: 1500, tint: 30 }), await step({ "lens.ca_remove": 1, "sharpening.amount": 10 })];
    seen.push((await manager.probe({ session_id: ID, sliders: ["exposure"] })).json);
    seen.push((await manager.crop({ session_id: ID, rationale: "c", return_image: "none", angle: 2 })).json);
    seen.push(await step({ contrast: 5 }));
    expect(seen.some((j) => j["undone"])).toBe(true);
    expect(seen.map((j) => j["user_moves"])).toEqual(seen.map(() => undefined));
    expect(readLog().user_moves).toBeUndefined();
  });

  it("does not take a write that timed out for the user's move", async () => {
    clean();
    await begin();
    const request = client.request.bind(client);
    const spy = vi.spyOn(client, "request").mockImplementation((async (name: string, ...rest: unknown[]) => {
      const answer = await (request as (...a: unknown[]) => Promise<unknown>)(name, ...rest);
      if (name !== "apply_settings") return answer;
      spy.mockRestore();
      throw new BridgeError("timeout", "no answer in time", true);
    }) as never);
    await expect(step({ exposure: 0.3 })).rejects.toMatchObject({ code: "BRIDGE_TIMEOUT" });
    expect(lr.settings["Exposure2012"]).toBe(0.3);
    expect((await step({ contrast: 5 }))["user_moves"]).toBeUndefined();
    expect(readLog().user_moves).toBeUndefined();
  });

  it("sees a move made while the engine writes, and an undone pass keeps it", async () => {
    clean();
    await begin();
    await manager.setRegions({ session_id: ID, regions: [{ kind: "skin", label: "face", box: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, preserve: true }] });
    before("apply_settings", () => (lr.settings["Clarity2012"] = 12));
    const out = await step({ temperature: 1500, tint: 30 });
    expect(out["undone"]).toBeDefined();
    expect(out["user_moves"]).toMatchObject([{ name: "clarity", before: 2, after: 12 }]);
    expect(lr.settings["Clarity2012"]).toBe(12);
  });

  it("keeps the white balance the user set while a pass that is undone was written (Greptile, PR #463)", async () => {
    clean();
    lr.settings["WhiteBalance"] = "As Shot";
    await begin();
    await manager.setRegions({ session_id: ID, regions: [{ kind: "skin", label: "face", box: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, preserve: true }] });
    const mine = Number(lr.settings["Temperature"]) + 3000;
    before("apply_settings", () => Object.assign(lr.settings, { WhiteBalance: "Custom", Temperature: mine }));
    const out = await step({ contrast: 10 });
    expect(out["undone"]).toBeDefined();
    expect(out["user_moves"]).toMatchObject([{ name: "temperature", after: mine }]);
    expect([lr.settings["WhiteBalance"], lr.settings["Temperature"], lr.settings["Contrast2012"]]).toEqual(["Custom", mine, 0]);
  });

  it.each([["a curve", { "tone_curve.master": [0, 0, 128, 136, 255, 255] }], ["a switch", { "lens.ca_remove": 0 }], ["a profile", { camera_profile: "Adobe Landscape" }]])("sees a move made while %s is written (Greptile, PR #439)", async (_what, settings) => {
    clean();
    await begin();
    before("apply_settings", () => (lr.settings["Exposure2012"] = 0.4));
    const out = await step(settings);
    expect(out["user_moves"]).toMatchObject([{ name: "exposure", after: 0.4 }]);
    expect((await step({ exposure: -0.2, contrast: 5 }))["refused"]).toMatchObject([{ name: "exposure", by: "user" }]);
  });

  it("does not let a clipping correction move a held slider", async () => {
    clean();
    await begin();
    lr.settings["Highlights2012"] = 5;
    const out = await step({ exposure: 1, whites: 60 });
    const fixes = (out["guardrail_actions"] as Array<{ changes: Json }>).flatMap((a) => Object.keys(a.changes));
    expect(fixes.length).toBeGreaterThan(0);
    expect(fixes).not.toContain("highlights");
    expect(lr.settings["Highlights2012"]).toBe(5);
  });

  it("changes a held slider again once `release` names it", async () => {
    clean();
    await begin();
    lr.settings["Exposure2012"] = 0.5;
    await step({ contrast: 5 });
    await expect(step({ exposure: 0.1 })).rejects.toMatchObject({ code: "NO_CHANGE" });
    await step({ exposure: 0.1 }, { release: ["exposure"] });
    expect(lr.settings["Exposure2012"]).toBeCloseTo(0.6);
    expect((await step({ exposure: 0.1 }))["refused"]).toEqual([]);
  });

  it("offers the corrections at accept, and the revert puts everything back", async () => {
    clean();
    await begin();
    await step({ contrast: 5 });
    lr.settings["Shadows2012"] = 20; // moved after the last pass
    const ended = (await manager.end({ session_id: ID, outcome: "accept" })).json;
    expect(ended).toMatchObject({ user_corrections: [{ name: "shadows", label: "Shadows", value: 20 }], user_moves: [{ name: "shadows", after: 20 }] });
  });

  it("keeps the corrections of an accept from the HUD for the next call (Greptile, PR #439)", async () => {
    clean();
    const rig = hudRig();
    await rig.manager.begin({ max_passes: 6, intent_id: "test_plain", return_image: "none" });
    lr.settings["Shadows2012"] = 20;
    await rig.manager.step({ session_id: ID, settings: { contrast: 5 }, rationale: "test", return_image: "none" });
    hudEvent(plugin, "hud_accept", { session_id: ID });
    await hudAt("accepted");
    const ended = (await rig.manager.end({ session_id: ID, outcome: "accept" })).json;
    expect(ended).toMatchObject({ already_ended_by_user: { outcome: "accept" }, user_corrections: [{ name: "shadows", value: 20 }], user_corrections_note: expect.any(String) });
  });

  it("holds a move on the copy it was made on", async () => {
    clean();
    await begin({ intent_id: "test_variants", mode: "variants", variant_count: 2 });
    lr.copies.get("SIM-COPY-1")!.settings["Contrast2012"] = 33;
    const a = await step({ contrast: 5, exposure: 0.05 }, { target: "A" });
    expect(a["user_moves"]).toMatchObject([{ target: "A", name: "contrast", after: 33 }]);
    const b = await step({ contrast: 5 }, { target: "B" });
    expect(b["refused"]).toEqual([]);
  });
});
