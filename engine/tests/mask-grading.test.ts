// Issue #349: color grading inside a mask. The names and values (params\mask-grading.ts) and the session passes of
// lr_edit_mask and lr_create_mask against a stand-in for the plugin's mask_controller. In Lightroom: maskgrade:check.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HelloResult } from "../src/bridge/index.js";
import type { FakeHandler } from "./helpers/fake-plugin.js";
import { GRADE_FIELDS, GRADE_PARAMS, MASK_TABLE_KEY, gradeValues, gradingOf, precheck, type Correction, type Grading } from "../src/params/index.js";
import { ID, clean, client, fails, lr, newManager, plugin, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();
afterEach(() => vi.restoreAllMocks());

const GRADE: Grading = { shadows: { hue: 220, sat: 30 }, blending: 70 };
const FRESH = Object.fromEntries(GRADE_PARAMS.map((p) => [p, p === "local_ColorgradeBlending" ? 50 : 0]));
const LINEAR = { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.1 } };
const pass = { session_id: ID, rationale: "test", return_image: "none" as const };

describe("params: a mask's grade", () => {
  it("names 14 values with the global ranges, and reads them back in the tools' shape", () => {
    expect(GRADE_FIELDS).toHaveLength(14);
    expect(gradeValues(GRADE)).toEqual({ local_ColorgradeShadowHue: 220, local_ColorgradeShadowSat: 30, local_ColorgradeBlending: 70 });
    expect(gradingOf({ ...FRESH, local_ColorgradeGlobalLum: -5 })).toMatchObject({ global: { hue: 0, lum: -5 }, blending: 50, balance: 0 });
    expect(gradingOf({ local_ColorgradeShadowHue: null })).toBeUndefined();
  });

  it("refuses an empty grade, a value outside its range, and a grade mixed with a table change", () => {
    const edit = (grading: Grading) => () => precheck({ op: "edit", mask_id: "X", grading });
    expect(edit({})).toThrow(/at least one/);
    expect(edit({ shadows: { hue: 361 } })).toThrow(/0\.\.360/);
    expect(edit({ balance: -101 })).toThrow(/-100\.\.100/);
    expect(() => precheck({ op: "edit", mask_id: "X", grading: GRADE, name: "x" })).toThrow(/own lr_edit_mask call/);
  });
});

/** The plugin's mask_controller, per mask; `old`: a plugin without `values`. */
type State = Record<string, Record<string, unknown>>;
const no = (code: string, message: string) => ({ ok: false, error: { code, message, recoverable: true } }) as const;
function installController(old = false, state: State = {}, develop = true, meanwhile?: () => void): void {
  plugin.handlers.set("mask_controller", (p) => {
    const given = (old ? {} : (p["values"] ?? {})) as Record<string, unknown>;
    if (Object.values(given).some((v) => typeof v !== "number")) return no("bad_request", "every value must be a finite number");
    if (!p["read"]) return no("bad_request", "name at least one curve, swatches or read");
    if (!develop) return no("not_in_develop", "press D");
    if (p["target_uuid"] === "probe") return no("target_mismatch", "another photo is selected");
    if (meanwhile) return meanwhile(), no("not_in_develop", "press D");
    const values = (state[String(p["mask_id"])] ??= { ...FRESH, local_Maincurve: [0, 0, 255, 255] });
    const read = () => Object.fromEntries((p["read"] as string[]).map((k) => [k, structuredClone(values[k] ?? null)]));
    const before = read();
    const written: string[] = [];
    const curves = ((p["curves"] ?? []) as Array<{ param: string; points: number[] }>).map((c) => [c.param, c.points] as const);
    for (const [k, v] of [...curves, ...Object.entries(given)]) if (JSON.stringify(values[k]) !== JSON.stringify(v)) (values[k] = v), written.push(k);
    return { ok: true, payload: { uuid: p["target_uuid"], mask_id: p["mask_id"], before, after: read(), written, settled: true, ms: 5 } };
  });
}

describe("session: grading", () => {
  const sent = () => plugin.received.filter((r) => r.name === "mask_controller" && r.payload["target_uuid"] !== "probe" && r.payload["mask_id"] !== "probe").map((r) => r.payload);
  /** The sim renders global settings only: while `graded()`, render 3 EV brighter, so the pass clips and is undone. */
  const brightens = (graded: () => boolean) => {
    const real = plugin.handlers.get("export_preview") as FakeHandler;
    plugin.handlers.set("export_preview", async (q, id) => {
      if (!graded()) return real(q, id);
      const saved = lr.settings["Exposure2012"];
      lr.settings["Exposure2012"] = Number(saved) + 3;
      try {
        return await real(q, id);
      } finally {
        lr.settings["Exposure2012"] = saved;
      }
    });
  };
  const versions = (extra: Partial<HelloResult>) => vi.spyOn(client, "hello").mockReturnValue({ ...(client.hello() as HelloResult), ...extra });
  const masks = () => (lr.settings[MASK_TABLE_KEY] as unknown[] | undefined) ?? [];
  const started = async () => {
    const m = newManager();
    await m.begin({ intent_id: "test_plain", return_image: "none", max_passes: 4 });
    return m;
  };
  beforeEach(() => {
    versions({ plugin_version: "1.10.0", lrc_version: "16.1" });
    installController();
  });

  it("lr_create_mask writes the mask, then its grade, in one pass; lr_edit_mask and lr_list_masks read it", async () => {
    const m = await started();
    const made = await m.createMask({ ...pass, kind: "linear", geometry: LINEAR, grading: GRADE });
    const id = String((made.json["mask"] as { id: string }).id);
    expect(made.json).toMatchObject({ pass: "1/4", controller: { grading: { shadows: { hue: 220, sat: 30 }, blending: 70 } } });
    expect(sent()[0]).toMatchObject({ mask_id: id, values: gradeValues(GRADE) });
    const edited = await m.editMask({ ...pass, mask_id: id, grading: { balance: 25 } });
    expect(edited.json).toMatchObject({ pass: "2/4", history_names: [], controller: { grading: { balance: 25, blending: 70 } } });
    const listed = await m.listMasks({ session_id: ID, live_mask_id: id });
    expect(listed.json["live"]).toMatchObject({ grading: { shadows: { hue: 220 }, balance: 25 } });
    expect(await fails(m.editMask({ ...pass, mask_id: id, grading: { balance: 25 } }))).toMatchObject({ code: "NO_CHANGE" });
  });

  it("refuses a Lightroom before 16 with nothing written", async () => {
    versions({ plugin_version: "1.10.0", lrc_version: "15.6" });
    const m = await started();
    expect(await fails(m.createMask({ ...pass, kind: "linear", geometry: LINEAR, grading: GRADE }))).toMatchObject({ code: "FEATURE_UNAVAILABLE" });
    expect(masks()).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it.each([
    ["a plugin that ignores values", true, true, "PLUGIN_TOO_OLD"],
    ["Lightroom outside Develop", false, false, "NOT_IN_DEVELOP"],
  ])("refuses a graded create for %s before anything is written", async (_why, old, develop, code) => {
    installController(old, {}, develop);
    const m = await started();
    expect(await fails(m.createMask({ ...pass, kind: "linear", geometry: LINEAR, grading: GRADE }))).toMatchObject({ code, message: expect.stringMatching(/Nothing was written/) });
    expect(masks()).toEqual([]);
    expect(plugin.received.filter((r) => r.name === "apply_settings")).toEqual([]);
  });

  it("takes out only the new mask when the grade fails after the write", async () => {
    const m = await started();
    await m.createMask({ ...pass, kind: "linear", name: "one", geometry: LINEAR });
    installController(false, {}, true, () => {
      lr.settings[MASK_TABLE_KEY] = [...masks(), { ...structuredClone(masks()[0] as Correction), CorrectionID: "BYHAND", CorrectionName: "by hand" }];
    });
    expect(await fails(m.createMask({ ...pass, kind: "linear", name: "two", geometry: LINEAR, grading: GRADE }))).toMatchObject({ code: "NOT_IN_DEVELOP", message: expect.stringMatching(/taken out again/) });
    expect((masks() as Correction[]).map((c) => c["CorrectionName"])).toEqual(["one", "by hand"]);
  });

  it("undoes a grade that clips, telling the plugin what the pass left", async () => {
    const state: State = {};
    installController(false, state);
    clean();
    const m = await started();
    const made = await m.createMask({ ...pass, kind: "linear", geometry: LINEAR });
    const id = String((made.json["mask"] as { id: string }).id);
    brightens(() => state[id]?.["local_ColorgradeShadowSat"] === 30);
    const out = await m.editMask({ ...pass, mask_id: id, grading: GRADE });
    const before = Object.fromEntries(Object.keys(gradeValues(GRADE)).map((k) => [k, FRESH[k]]));
    expect(sent()[1]).toMatchObject({ values: before, expect: gradeValues(GRADE) });
    expect(out.json).toMatchObject({ guardrail_actions: [{ kind: "reverted" }], controller: { grading: { blending: 50 } } });
  });

  it("answers no grade for a graded create that was undone", async () => {
    const state: State = {};
    installController(false, state);
    clean();
    brightens(() => masks().length > 0 && Object.keys(state).length > 0);
    const m = await started();
    const out = await m.createMask({ ...pass, kind: "linear", geometry: LINEAR, grading: GRADE });
    expect(out.json).toMatchObject({ undone: { limit: "clip_high" }, masks: [] });
    expect(out.json["controller"]).toBeUndefined();
  });

  it("refuses a graded edit for a plugin that ignores the grade, with its curve not written either", async () => {
    const state: State = {};
    installController(false, state);
    const m = await started();
    const made = await m.createMask({ ...pass, kind: "linear", geometry: LINEAR });
    const id = String((made.json["mask"] as { id: string }).id);
    installController(true, state);
    const before = sent().length;
    const curves = { main: [[0, 0], [128, 150], [255, 255]] as Array<[number, number]> };
    expect(await fails(m.editMask({ ...pass, mask_id: id, curves, grading: GRADE }))).toMatchObject({ code: "PLUGIN_TOO_OLD", message: expect.stringMatching(/Nothing was written/) });
    expect(sent()).toHaveLength(before);
    expect(state[id]).toBeUndefined(); // the controller never reached the mask
  });
});
