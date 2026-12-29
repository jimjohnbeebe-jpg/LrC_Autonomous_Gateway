// Glow (issue #348): the ranges against the getRange record, and, against the simulated Lightroom, a photo that holds
// the keys (Lightroom 16, sim useGlow) and one that does not (15.x, the sim's default), which must not be written them.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { captureLook } from "../src/mcp/look-capture.js";
import { setDevelopSettings } from "../src/mcp/tools-develop.js";
import { CANONICAL_PARAMS, GLOW_RUN } from "../src/params/canonical.js";
import { absentFeature, loadDefaultParamMap } from "../src/params/index.js";
import { selectPresetSettings } from "../src/presets/index.js";
import { PreviewService } from "../src/preview/index.js";
import { baseMaxStep, isChoice } from "../src/session/rules.js";
import { MASK_GROUPS } from "../src/sync/mask.js";
import { installDevelop } from "./helpers/develop-sim.js";
import { installCompare } from "./helpers/compare-sim.js";
import { GLOW_DEFAULTS } from "./helpers/lightroom-sim.js";
import { installPresets } from "./helpers/presets-sim.js";
import { userDir } from "./helpers/session-harness.js";
import { acceptedSession, addCopy, client, logDir, lr, map, plugin, sent, sync, syncFails, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const glow = [...CANONICAL_PARAMS.keys()].filter((n) => n.startsWith("glow."));
const writes = () => [...sent("apply_settings"), ...sent("set_develop_settings"), ...sent("create_checkpoint"), ...sent("apply_preset")];
const code = async (p: Promise<unknown>): Promise<{ code: string; message: string }> => {
  try {
    await p;
  } catch (err) {
    return toToolError(err);
  }
  throw new Error("expected the call to fail");
};
const begin = async (extra: Record<string, unknown> = {}): Promise<string> => (await tools.beginSession({ intent_id: "test_plain", return_image: "none", ...extra })).json["session_id"] as string;
const stepTo = (session_id: string, settings: Record<string, unknown>) => tools.step({ session_id, settings, rationale: "test", return_image: "none" });

describe("glow: the map", () => {
  it("has the seven sliders with the ranges getRange answered on both photos", () => {
    const steps = (JSON.parse(readFileSync(fileURLToPath(new URL(`../../${GLOW_RUN}`, import.meta.url)), "utf8")) as { steps: Array<{ step: string; detail: { ranges: Array<{ name: string; min: number; max: number }> } }> }).steps;
    expect(glow).toHaveLength(7);
    for (const step of steps.filter((s) => s.step.endsWith("default: ranges"))) {
      const read = new Map(step.detail.ranges.map((r) => [r.name, r]));
      for (const name of glow) {
        const spec = CANONICAL_PARAMS.get(name) as { sdkKey: string; min: number; max: number };
        expect([spec.min, spec.max], name).toEqual([read.get(spec.sdkKey)?.min, read.get(spec.sdkKey)?.max]);
      }
    }
  });

  it("caps each slider per pass, the style being a choice", () => {
    expect(glow.map((n) => baseMaxStep(n))).toEqual([30, null, 30, 30, 30, 90, 30]);
    expect(isChoice("glow.style")).toBe(true);
  });

  it("refuses a style between two choices", () => {
    for (const name of ["glow.style", "vignette.style"]) {
      expect(() => loadDefaultParamMap().toSdk({ [name]: 2.5 }, { processVersion: "15.4", pipeline: "raw" })).toThrow(`${name} must be a whole number`);
    }
  });

  it("names the feature of a key the photo lacks, by canonical name or SDK key", () => {
    expect(absentFeature(["exposure", "glow.amount"], {})).toBe("Glow");
    expect(absentFeature(["GlowStyle"], { Glow: 0 })).toBe("Glow");
    expect(absentFeature(["ReshapeAmount"], {})).toBe("Projection");
    expect(absentFeature(["exposure", "Glow"], { Glow: 0 })).toBeNull();
    expect(loadDefaultParamMap().fromSdk(lr.settings).settings["glow.amount"]).toBeUndefined();
  });
});

describe("glow: a photo that has it", () => {
  beforeEach(() => lr.useGlow());

  it("steps with the caps, takes the style in one pass, and the revert puts it back", async () => {
    const id = await begin();
    const out = await stepTo(id, { "glow.amount": 80, "glow.style": 3, "glow.direction": -180 });
    expect(out.json["settings"]).toMatchObject({ "glow.amount": 30, "glow.style": 4, "glow.direction": -90 });
    await tools.endSession({ session_id: id, outcome: "revert" });
    expect(lr.settings).toMatchObject(GLOW_DEFAULTS);
  });

  const amount = { source: { settings: { "glow.amount": 20 } }, adaptive_exposure: false, return_image: "none" } as const;

  it("is restored by a snapshot", async () => {
    installDevelop(plugin, lr);
    lr.settings["Glow"] = 25;
    const made = await tools.createSnapshot({ uuid: lr.uuid, name: "glow 25" });
    lr.settings["Glow"] = 60;
    await tools.applySnapshot({ uuid: lr.uuid, snapshot_id: (made.json["snapshot"] as { id: string }).id, confirm: true });
    expect(lr.settings["Glow"]).toBe(25);
  });

  it("is written by lr_sync_series, lr_set_develop_settings and a checkpoint", async () => {
    installCompare(plugin, lr);
    const copy = addCopy(1);
    await sync({ ...amount, targets: { uuids: [copy] } });
    expect(lr.settingsOf(copy)["Glow"]).toBe(20);
    const set = await tools.call(setDevelopSettings, { uuids: [lr.uuid], settings: { Glow: 15 } });
    expect(set.json["failed"] ?? []).toEqual([]);
    expect(lr.settings["Glow"]).toBe(15);
    installPresets([]);
    await tools.createCheckpoint({ name: "g v1", settings: { "glow.amount": 20 } });
    expect(sent("create_checkpoint")).toHaveLength(1);
  });

  it("goes into a checkpoint of the photo's own settings, and not into a preset file", async () => {
    installPresets([]);
    lr.settings["Glow"] = 40;
    await tools.createCheckpoint({ name: "own v1" });
    expect((sent("create_checkpoint")[0] as { settings: Record<string, unknown> }).settings).toMatchObject({ Glow: 40, GlowStyle: 1 });
    expect(selectPresetSettings(map, lr.settings, [...MASK_GROUPS]).written.filter((n) => n.startsWith("glow."))).toEqual([]);
  });

  it("is shown by the context and metadata reads", async () => {
    plugin.handlers.set("get_metadata", () => ({ ok: true, payload: { uuid: lr.uuid, filename: "a.NEF", title: "", caption: "", headline: "", flag: 0, capture_seconds: false, keywords: [], gps: false, stack: false } }));
    const context = JSON.stringify((await tools.getActivePhotoContext()).json);
    const metadata = JSON.stringify((await tools.getMetadata({ uuids: [lr.uuid], raw: true })).json);
    for (const name of glow) {
      expect(context, name).toContain(`"${name}"`);
      expect(metadata, name).toContain(`"${name}"`);
    }
  });

  it("is restored by lr_reset in the sim", async () => {
    installDevelop(plugin, lr);
    lr.settings["Glow"] = 40;
    const out = await tools.resetDevelop({ uuids: [lr.uuid], confirm: true });
    expect((out.json["photos"] as Array<{ changed: unknown }>)[0]?.changed).toMatchObject({ "glow.amount": { before: 40, after: 0 } });
  });
});

describe("glow: stored before Glow, or off", () => {
  const onto = (uuid: string, source: Parameters<typeof sync>[0]["source"], adaptive = false) => ({ source, targets: { uuids: [uuid] as string[] }, adaptive_exposure: adaptive, return_image: "none" as const });

  it("does not call a recipe's source changed for untouched Glow, but does once it is used", async () => {
    const { id } = await acceptedSession();
    lr.useGlow();
    const copy = addCopy(1);
    expect((await sync(onto(copy, { session_id: id }, true))).json["applied"]).toBe(1);
    lr.settings["Glow"] = 30;
    expect(await syncFails(onto(copy, { session_id: id }, true))).toMatchObject({ code: "SOURCE_CHANGED", message: expect.stringContaining("(glow.amount)") });
  });

  it("does not list untouched Glow as differing after reverting a session left open", async () => {
    const id = await begin();
    lr.useGlow(); // Lightroom upgraded: the photo and its snapshot now hold the defaults
    for (const s of lr.snapshots.values()) Object.assign(s, GLOW_DEFAULTS);
    const next = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => Promise.resolve() });
    expect((await next.endSession({ session_id: id, outcome: "revert" })).json["revert"]).toMatchObject({ differing: [] });
  });

  it("goes onto a photo without it, less the Glow that is off", async () => {
    lr.useGlow();
    const view = loadDefaultParamMap().fromSdk(lr.settings);
    expect(Object.keys(captureLook(view, loadDefaultParamMap().cameraProfiles()).set).filter((n) => n.startsWith("glow."))).toEqual([]);
    const { id } = await acceptedSession([{ exposure: 0.2 }]);
    const copy = addCopy(1);
    for (const key of Object.keys(GLOW_DEFAULTS)) delete lr.settingsOf(copy)[key];
    const out = await sync(onto(copy, { session_id: id }));
    expect(out.json).toMatchObject({ applied: 1, targets: [{ not_transferable: [{ group: "effects", names: [...glow].sort() }] }] });
  });
});

describe("glow: a photo without it (Lightroom 15)", () => {
  it("is not written by lr_step, which keeps the pass", async () => {
    const id = await begin();
    const before = writes().length;
    const e = await code(stepTo(id, { exposure: 0.1, "glow.amount": 10 }));
    expect(e).toMatchObject({ code: "FEATURE_UNAVAILABLE", message: expect.stringContaining("Glow needs Lightroom Classic 16 or later: this photo has no Glow setting") });
    expect(e.message).toContain("Lightroom 15.5.1");
    expect(writes()).toHaveLength(before);
  });

  it("is not written by lr_begin_session with an intent that sets it, before the snapshot", async () => {
    const { intent } = await import("./helpers/session-harness.js");
    intent("test_glow", { schema_version: 3, set: { "glow.amount": 20 } });
    expect((await code(begin({ intent_id: "test_glow" }))).code).toBe("FEATURE_UNAVAILABLE");
    expect([...sent("create_snapshot"), ...writes()]).toEqual([]);
  });

  it("is not written by lr_set_develop_settings, lr_sync_series or a checkpoint", async () => {
    installDevelop(plugin, lr);
    installPresets([{ name: "Glow look", folder: "Plugin Develop Presets", scope: "plugin", uuid: "P-1", file: "x.lrtemplate", settings: { Glow: 20 } }]);
    const set = await tools.call(setDevelopSettings, { uuids: [lr.uuid], settings: { Glow: 20 } });
    expect(set.json["failed"]).toEqual([expect.objectContaining({ code: "FEATURE_UNAVAILABLE", message: expect.stringContaining("this photo has no Glow setting") })]);
    const synced = await sync({ source: { settings: { "glow.amount": 20 } }, targets: { uuids: [addCopy(1)] }, adaptive_exposure: false, return_image: "none" }).then((o) => JSON.stringify(o.json), (err) => JSON.stringify(toToolError(err)));
    expect(synced).toContain("this photo has no Glow setting");
    const applied = await tools.applyPreset({ preset_uuid: "P-1", uuids: [lr.uuid] });
    expect(applied.json["failed"]).toEqual([expect.objectContaining({ code: "FEATURE_UNAVAILABLE" })]);
    expect((await code(tools.createCheckpoint({ name: "g v1", settings: { "glow.amount": 20 } }))).code).toBe("FEATURE_UNAVAILABLE");
    expect([...writes(), ...sent("create_snapshot")]).toEqual([]);
  });
});
