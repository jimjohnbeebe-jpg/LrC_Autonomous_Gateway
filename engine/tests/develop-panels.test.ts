// GitHub issue #309: lr_set_lens_blur, lr_edit_point_colors (tools-develop-panels.ts), lr_spots (tools-spots.ts; issue #372's part: spots.test.ts), params (params\develop-panels.ts)
// and the decoded parts of lr_get_metadata raw, against the simulated Lightroom with stand-ins for the plugin's commands.

import path from "node:path";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { PANEL_DEFS } from "../src/mcp/defs-develop-panels.js";
import { Tools } from "../src/mcp/index.js";
import { editPointColors, setLensBlur, type SetLensBlurArgs } from "../src/mcp/tools-develop-panels.js";
import { spots } from "../src/mcp/tools-spots.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { lensBlurOf, lensBlurStored, lensBlurWrites, spotsOf, spotsTook } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const census = (file: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, "../../docs/reports/phase8/S10/census", file), "utf8")).settings as Record<string, unknown>;
const BLUR = (census("s10__DSC0028.NEF__268D3EFD.json")["Look"] as { Parameters: { LensBlur: Record<string, unknown> } }).Parameters.LensBlur;
/** What Ring stores [handle: docs\reports\phase11\DEVELOP-309.md "What each bokeh shape stores", run 3]. */
const RING = { BokehShape: 1, BokehShapeDetail: 3, BokehAspect: 0, BokehRotation: 0, SphericalAberration: 25 };
const SWATCHES = census("s10_20260906-_OZ80005-Rendered.dng__DDABB6F1.json")["PointColors"] as Array<Record<string, unknown>>;
const SPOT = (census("s10__DSC0103.NEF__C3006593.json")["RetouchAreas"] as Array<Record<string, unknown>>)[0]!;
const SPOT_ID = "F36FB270-884F-43E2-A8E7-727705931EA3";
const DSC0103 = census("s10__DSC0103.NEF__C3006593.json");
const PICT0019 = census("s10_PICT0019.DNG__2E3CFAC0.json");

let tools: Tools;
beforeEach(() => {
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
});

const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
const photo = (out: ToolOutput) => (out.json["photos"] as Array<Record<string, unknown>>)[0]!;
const failure = (out: ToolOutput) => (out.json["failed"] as Array<{ code: string; message: string }>)[0]!;
/** A command that snapshots, lets `change` edit the stored settings and answers with them; `status` as the plugin would say. */
function answers(command: string, change: (p: Record<string, unknown>, s: Record<string, unknown>) => Record<string, unknown> | void, status = "applied"): void {
  plugin.handlers.set(command, async (p, id) => {
    const snap = await plugin.handlers.get("create_snapshot")!({ photo_uuid: p["photo_uuid"], name: p["snapshot_name"] }, id);
    const snapshot = { id: (snap as unknown as { payload: { snapshot_id: string } }).payload.snapshot_id, name: p["snapshot_name"] };
    const extra = change(p, lr.settings) ?? {};
    return { ok: true, payload: { uuid: p["photo_uuid"], status, snapshot, read_back: structuredClone(lr.settings), ms: 5, ...extra } };
  });
}

describe("lr_get_metadata raw: true", () => {
  const develop = async () => ((await tools.getMetadata({ uuids: [lr.uuid], raw: true })).json["photos"] as Array<{ develop: Record<string, unknown> }>)[0]!.develop;
  it("decodes Lens Blur, the photo's Point Color and the spots as Lightroom stored them", async () => {
    Object.assign(lr.settings, { LensBlur: BLUR, PointColors: SWATCHES, RetouchAreas: [SPOT] });
    const d = await develop();
    expect(d["lens_blur"]).toEqual({ active: false, amount: 50, cat_eye: 0, highlights_boost: 50, focal_range: { near: 0, far: 100 }, bokeh: "Circle", bokeh_shape: 0 });
    expect(d["point_colors"]).toHaveLength(SWATCHES.length);
    expect((d["point_colors"] as Array<Record<string, unknown>>)[0]).toMatchObject({ src_hue: SWATCHES[0]!["SrcHue"], hue_range: expect.any(Array) });
    expect(d["spots"]).toEqual([{ index: 1, id: SPOT_ID, type: "heal_patchmatch", opacity: 1, fill: "firefly", at: [0.172984, 0.355131] }]);
  });
  it("reads every stored spot from RemoveAreas, of which RetouchAreas is a part", async () => {
    Object.assign(lr.settings, { RemoveAreas: DSC0103["RemoveAreas"], RetouchAreas: DSC0103["RetouchAreas"] });
    const four = (await develop())["spots"] as Array<Record<string, unknown>>;
    expect(four).toHaveLength(4);
    expect(four[0]).toMatchObject({ id: "896C9C0A-2138-4EFB-B6F1-6053B1614143", at: [0.199732, 0.836779] });
    expect(four[2]).toMatchObject({ id: SPOT_ID });
    delete lr.settings["RetouchAreas"];
    lr.settings["RemoveAreas"] = PICT0019["RemoveAreas"];
    expect((await develop())["spots"]).toMatchObject([{ index: 1, at: [0.465914, 0.402508] }]);
  });
  it("gives null and [] for absent and empty tables, also on a photo the map refuses", async () => {
    Object.assign(lr.settings, { LensBlur: [], PointColors: {}, ProcessVersion: "6.7" });
    delete lr.settings["RetouchAreas"];
    expect(await develop()).toMatchObject({ settings: null, lens_blur: null, point_colors: [], spots: [] });
    expect(spotsOf([{}])).toEqual([{ index: 1, id: expect.stringMatching(/^[0-9a-f]{12}$/), type: null, opacity: null }]);
    expect(spotsOf([{ Opacity: 1, IngestInfo: "a" }])[0]!.id).toBe(spotsOf([{ IngestInfo: "b", Opacity: 0.5 }])[0]!.id);
    expect(lensBlurOf({ LensBlur: { Active: true, FocalRange: "x" } })).toMatchObject({ active: true, amount: null, focal_range: null });
  });
});

describe("lr_set_lens_blur", () => {
  const set = (a: Omit<SetLensBlurArgs, "uuids">) => tools.call(setLensBlur, { uuids: [lr.uuid], ...a });
  const stores = (fields: Record<string, unknown>, bokeh: Record<string, string> = {}) =>
    answers("set_lens_blur", (_p, s) => {
      s["LensBlur"] = { ...BLUR, ...fields };
      return bokeh;
    });
  /** The AI update as Lightroom 16.1 did it: the depth layer is rebuilt, and a range not marked as set by hand (3) is replaced by its own. */
  const updates = (rebuilds = true) =>
    plugin.handlers.set("update_ai_settings", (p) => {
      const blur = lr.settings["LensBlur"] as Record<string, unknown>;
      if (blur["FocalRangeSource"] !== 3) blur["FocalRange"] = "-80 0 28 108";
      if (rebuilds) lr.settings["DepthMapInfo"] = { BaseLayeredDepthInputDigest: `for ${String(blur["FocalRange"])}` };
      return { ok: true, payload: { uuid: p["photo_uuid"], status: "started", state: "started" } };
    });
  beforeEach(() => {
    lr.settings["LensBlur"] = [];
    lr.settings["DepthMapInfo"] = { BaseLayeredDepthInputDigest: "for -80 0 28 108" };
    updates();
  });

  it("turns it on before the values, and off last", () => {
    expect(lensBlurWrites({ amount: 30, focal_range: { near: 10, far: 40 }, active: false })).toEqual({
      writes: [{ param: "LensBlurActive", value: true }, { param: "LensBlurAmount", value: 30 }, { param: "LensBlurFocalRange", value: "-70 10 40 120" }],
      off: { param: "LensBlurActive", value: false },
    });
    expect(lensBlurWrites({ active: false }).writes).toEqual([]);
    expect(lensBlurStored({ amount: 30, focal_range: { near: 10, far: 40 }, active: false })).toEqual({ key: "LensBlur", fields: { BlurAmount: 30, Active: false }, focal: { field: "FocalRange", near: 10, far: 40 } });
  });

  it("names the bokeh by the five numbers each style stores, and does not guess another", () => {
    const stored = (n: number[]) => lensBlurOf({ LensBlur: Object.fromEntries(["BokehShape", "BokehShapeDetail", "BokehAspect", "BokehRotation", "SphericalAberration"].map((k, i) => [k, n[i]])) })?.bokeh;
    // docs\reports\phase11\DEVELOP-309.md "What each bokeh shape stores", run 3
    expect([[0, 0, 0, 0, 0], [0, 0, 0, 0, 80], [0, 1, 0, 50, 0], [1, 3, 0, 0, 25], [0, 0, -100, 0, 0]].map(stored)).toEqual(["Circle", "SoapBubble", "Blade", "Ring", "Anamorphic"]);
    expect(stored([1, 3, 0, 0, 24])).toBeNull();
  });

  it("does not ask Lightroom for a bokeh the photo has", async () => {
    lr.settings["LensBlur"] = { ...BLUR, Active: true, ...RING };
    expect(photo(await set({ bokeh: "Ring" })).status).toBe("unchanged");
    expect(sent("set_lens_blur")).toEqual([]);
  });

  it("is applied when the stored settings hold what was asked", async () => {
    stores({ Active: true, BlurAmount: 30, FocalRange: "-70 10 40 120", FocalRangeSource: 1, ...RING }, { bokeh_before: "Circle", bokeh: "Ring" });
    const p = photo(await set({ amount: 30, focal_range: { near: 10, far: 40 }, bokeh: "Ring" }));
    expect(p).toMatchObject({ status: "applied", lens_blur: { before: null, after: { active: true, amount: 30, focal_range: { near: 10, far: 40 } } }, changed: { lens_blur: { before: null, after: { amount: 30 } } } });
    expect(p).not.toHaveProperty("decoded");
    expect(sent("set_lens_blur")[0]).toMatchObject({ bokeh: "Ring", snapshot_name: expect.stringMatching(/^AVG pre-lens-blur /) });
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("marks a focus range as set by hand, then has the depth layer rebuilt, so that the next export asks nothing", async () => {
    stores({ Active: true, FocalRange: "-70 10 40 120", FocalRangeSource: 1 });
    const p = photo(await set({ focal_range: { near: 10, far: 40 } }));
    expect(p).toMatchObject({ status: "applied", lens_blur: { after: { focal_range: { near: 10, far: 40 } } } });
    expect(p).not.toHaveProperty("note");
    expect(sent("apply_settings")[0]).toMatchObject({ settings: { LensBlur: { FocalRange: "-70 10 40 120", FocalRangeSource: 3 } } });
    expect(lr.settings["DepthMapInfo"]).toEqual({ BaseLayeredDepthInputDigest: "for -70 10 40 120" });
    expect(photo(await set({ focal_range: { near: 10, far: 40 } })).status).toBe("unchanged");
    stores({ Active: true, BlurAmount: 30 });
    await set({ amount: 30 });
    expect(sent("update_ai_settings")).toHaveLength(1);
  });

  it("says so when no new depth layer comes, rebuilds none for a blur left off, and puts the photo back when the update fails", async () => {
    updates(false);
    stores({ Active: true, FocalRange: "-70 10 40 120" });
    let t = 0;
    const slow = await tools.call((ctx, a: SetLensBlurArgs) => setLensBlur(ctx, a, { now: () => (t += 8000), ms: 1e9 }), { uuids: [lr.uuid], focal_range: { near: 10, far: 40 } });
    expect(photo(slow)).toMatchObject({ status: "applied", note: expect.stringContaining("AI updates") });
    stores({ Active: false, FocalRange: "-80 0 20 100" });
    expect(photo(await set({ active: false, focal_range: { near: 0, far: 20 } })).status).toBe("applied");
    expect(sent("update_ai_settings")).toHaveLength(1);
    stores({ Active: true, FocalRange: "-70 10 40 120" });
    plugin.handlers.set("update_ai_settings", () => ({ ok: false, error: { code: "photo_not_found", message: "gone", recoverable: false } }));
    expect(photo(await set({ focal_range: { near: 10, far: 40 } }))).toMatchObject({ status: "failed", put_back: true, reason: expect.stringContaining("keeping the focus range failed") });
  });

  it("puts the photo back when a value, or the bokeh, was not stored", async () => {
    stores({ Active: true, BlurAmount: 50 });
    expect(photo(await set({ amount: 30 }))).toMatchObject({ status: "not_taken", put_back: true, reason: expect.stringMatching(/did not store amount; the photo was put back/), lens_blur: { after: null }, changed: {} });
    stores({ Active: true }, { bokeh_before: "Circle", bokeh: "Ring" }); // the style reads back, but no stored bokeh number changes
    lr.settings["LensBlur"] = { ...BLUR, Active: true };
    expect(photo(await set({ bokeh: "Ring" }))).toMatchObject({ status: "not_taken", reason: expect.stringContaining("bokeh") });
    expect(sent("apply_snapshot")).toHaveLength(2);
  });

  it("puts the photo back after a failure part of the way, and sends nothing for what already is so or a legacy photo", async () => {
    answers("set_lens_blur", (_p, s) => ((s["LensBlur"] = { ...BLUR, Active: true }), { reason: "Lightroom did not take LensBlurAmount = 30" }), "failed");
    expect(photo(await set({ amount: 30 }))).toMatchObject({ status: "failed", put_back: true, reason: expect.stringContaining("LensBlurAmount") });
    expect(photo(await set({ active: false }))).toMatchObject({ status: "unchanged" });
    lr.settings["ProcessVersion"] = "6.7";
    expect(failure(await set({ amount: 30 })).message).toMatch(/process version/i);
    expect(sent("set_lens_blur")).toHaveLength(1);
  });

  it("checks the ranges at the tool, and an older plugin gives FEATURE_UNAVAILABLE", async () => {
    const s = PANEL_DEFS.find((d) => d.name === "lr_set_lens_blur")!.schema;
    expect(s.safeParse({ uuids: ["A"], amount: 100 }).success).toBe(true);
    for (const bad of [{}, { amount: 101 }, { bokeh: "Star" }, { focal_range: { near: 60, far: 40 } }, { focal_range: { near: -1, far: 40 } }]) expect(s.safeParse({ uuids: ["A"], ...bad }).success).toBe(false);
    plugin.handlers.set("set_lens_blur", () => ({ ok: false, error: { code: "unknown_command", message: "?", recoverable: false } }));
    expect(failure(await set({ amount: 30 })).code).toBe("FEATURE_UNAVAILABLE");
  });
});

describe("lr_edit_point_colors", () => {
  const edit = (a: Record<string, unknown>) => tools.call(editPointColors, { uuids: [lr.uuid], ...a } as never);
  const list = () => lr.settings["PointColors"] as Array<Record<string, unknown>>;
  beforeEach(() => void (lr.settings["PointColors"] = structuredClone(SWATCHES)));

  it("sends the photo's own list and how many swatches it holds, and judges the stored list", async () => {
    answers("edit_point_colors", (p) => void Object.assign(list()[0]!, (p["swatches"] as { swatch: object }).swatch));
    const p = photo(await edit({ action: "update", index: 1, swatch: { sat_scale: 0.4 } }));
    expect(p["status"]).toBe("applied");
    expect(sent("edit_point_colors")[0]).toMatchObject({ swatches: { param: "PointColors", action: "update", index: 1, swatch: { SatScale: 0.4 }, max: 8, count: SWATCHES.length, tolerance: 0.001 } });
  });

  it("takes a change of one step (0.01) for a change, and judges it", async () => {
    list()[0]!["HueShift"] = 0;
    answers("edit_point_colors", () => undefined, "unchanged"); // Lightroom ignores it
    expect(photo(await edit({ action: "update", index: 1, swatch: { hue_shift: 0.01 } }))).toMatchObject({ status: "not_taken" });
    expect(sent("edit_point_colors")).toHaveLength(1);
  });

  it("puts the photo back when another swatch changed too, or the delete was not stored", async () => {
    answers("edit_point_colors", () => void list().push({ SrcHue: 1, SrcSat: 0.5, SrcLum: 0.5 }, { SrcHue: 2, SrcSat: 0.5, SrcLum: 0.5 }));
    expect(photo(await edit({ action: "add", swatch: { src_hue: 1, src_sat: 0.5, src_lum: 0.5 } }))).toMatchObject({ status: "not_taken", put_back: true });
    expect(list()).toHaveLength(SWATCHES.length);
    answers("edit_point_colors", () => undefined, "unchanged");
    expect(photo(await edit({ action: "delete", index: 1 }))).toMatchObject({ status: "not_taken" });
  });

  it("sends the swatch's own color with two decimals, as Lightroom stores it (issue #427)", async () => {
    answers("edit_point_colors", (p) => void list().push({ ...(p["swatches"] as { swatch: Record<string, unknown> }).swatch }));
    expect(photo(await edit({ action: "add", swatch: { src_hue: 3.801, src_sat: 0.3432, src_lum: 0.8751, hue_shift: 0.1 } }))).toMatchObject({ status: "applied" });
    expect(list().at(-1)).toMatchObject({ SrcHue: 3.8, SrcSat: 0.34, SrcLum: 0.88, HueShift: 0.1 });
  });

  it("sends the shifts and the amount with two decimals too (the certification run with OpenCode)", async () => {
    answers("edit_point_colors", (p) => void list().push({ ...(p["swatches"] as { swatch: Record<string, unknown> }).swatch }));
    const swatch = { src_hue: 1, src_sat: 0.5, src_lum: 0.5, hue_shift: 0.124, sat_scale: -0.126, lum_scale: 0.031, range_amount: 0.456 };
    expect(photo(await edit({ action: "add", swatch }))).toMatchObject({ status: "applied" });
    expect(list().at(-1)).toMatchObject({ HueShift: 0.12, SatScale: -0.13, LumScale: 0.03, RangeAmount: 0.46 });
  });

  it("refuses an index the photo does not have and a ninth swatch, and leaves an empty list alone", async () => {
    expect(failure(await edit({ action: "delete", index: 8 })).code).toBe("INVALID_ARGUMENTS");
    lr.settings["PointColors"] = Array.from({ length: 8 }, () => SWATCHES[0]);
    expect(failure(await edit({ action: "add", swatch: { src_hue: 1, src_sat: 0.5, src_lum: 0.5 } })).message).toMatch(/already has 8/);
    lr.settings["PointColors"] = [];
    expect(photo(await edit({ action: "clear" }))).toMatchObject({ status: "unchanged" });
    expect(sent("edit_point_colors")).toEqual([]);
  });
});

describe("lr_spots", () => {
  const heal = { ...SPOT, SpotType: "heal", Opacity: 0.8, Masks: [{ ...(SPOT["Masks"] as object[])[0], MaskID: "HEAL" }] };
  const areas = () => lr.settings["RetouchAreas"] as Array<Record<string, unknown>>;
  const on = (a: Record<string, unknown>) => tools.call(spots, { uuid: lr.uuid, ...a } as never);
  /** As a caller does it: the id of the spot at that index, from the list. */
  const change = async (a: { action: string; index: number } & Record<string, unknown>) => {
    const listed = (await on({ action: "list" })).json["spots"] as Array<{ id: string }>;
    return on({ id: listed[a.index - 1]?.id ?? "none", ...a });
  };
  beforeEach(() => {
    lr.settings["RetouchAreas"] = structuredClone([SPOT, heal]);
    delete lr.settings["RemoveAreas"];
    plugin.handlers.set("list_spots", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], spots: structuredClone(areas()) } }));
  });

  it("lists the spots", async () => {
    expect((await on({ action: "list" })).json).toMatchObject({ count: 2, spots: [{ index: 1, type: "heal_patchmatch" }, { index: 2, type: "heal", opacity: 0.8 }] });
  });

  it("sends the spot just listed, and sets the opacity of a heal spot only", async () => {
    answers("edit_spot", (p) => (Object.assign(areas()[Number(p["index"]) - 1]!, p["set"]), { spots: structuredClone(areas()), warning: "tool not put back" }));
    expect(photo(await change({ action: "set_opacity", index: 2, opacity: 0.5 }))).toMatchObject({ status: "applied", warning: "tool not put back", spots: [{ opacity: 1 }, { opacity: 0.5 }], changed: { spots: { before: [{ opacity: 1 }, { opacity: 0.8 }], after: [{ opacity: 1 }, { opacity: 0.5 }] } } });
    expect(sent("edit_spot")[0]).toMatchObject({ index: 2, expect: { SpotType: "heal", Opacity: 0.8 }, set: { Opacity: 0.5 } });
    expect(sent("edit_spot")[0]!["expect"]).not.toHaveProperty("IngestInfo");
    expect(photo(await change({ action: "set_opacity", index: 2, opacity: 0.5 }))["status"]).toBe("unchanged");
    expect(failure(await change({ action: "set_opacity", index: 1, opacity: 0.5 })).message).toMatch(/type heal_patchmatch/);
    expect(sent("edit_spot")).toHaveLength(1);
  });

  it("acts only on the spot whose id was listed", async () => {
    expect(failure(await on({ action: "delete", index: 1, confirm: true })).message).toMatch(/needs id/);
    expect(failure(await on({ action: "delete", index: 1, id: "HEAL", confirm: true })).message).toMatch(/spots changed since/);
    expect(sent("edit_spot")).toEqual([]);
  });

  it("does not take another spot's opacity for the change", async () => {
    areas()[0] = { ...areas()[0]!, SpotType: "heal", Opacity: 1 };
    const stale = () => structuredClone([areas()[0]!, { ...heal, Opacity: 1 }]);
    answers("edit_spot", () => ({ spots: stale() }), "unchanged"); // the controller echoes it, nothing is stored
    expect(photo(await change({ action: "set_opacity", index: 2, opacity: 1 }))).toMatchObject({ status: "not_taken" });
  });

  it("ignores the stamp Lightroom renews on the other spots, and deletes a spot only RemoveAreas holds", async () => {
    expect(spotsTook([SPOT, SPOT], [{ ...SPOT, IngestInfo: "B" }], 1)).toBe(true);
    delete lr.settings["RetouchAreas"];
    lr.settings["RemoveAreas"] = structuredClone(DSC0103["RemoveAreas"]);
    const all = () => lr.settings["RemoveAreas"] as Array<Record<string, unknown>>;
    plugin.handlers.set("list_spots", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], spots: structuredClone(all()) } }));
    answers("edit_spot", () => {
      all().splice(0, 1);
      for (const s of all()) s["IngestInfo"] = "B";
      return { spots: structuredClone(all()) };
    });
    const p = photo(await change({ action: "delete", index: 1, confirm: true }));
    expect(p).toMatchObject({ status: "applied" });
    expect(p["spots"]).toHaveLength(3);
    lr.settings["RemoveAreas"] = structuredClone(PICT0019["RemoveAreas"]);
    expect(photo(await change({ action: "delete", index: 1, confirm: true }))).toMatchObject({ status: "applied", spots: [] });
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("deletes only with confirm, and puts back a photo that lost another spot", async () => {
    expect(failure(await on({ action: "delete", index: 1 })).message).toMatch(/confirm: true/);
    expect(failure(await change({ action: "delete", index: 3, confirm: true })).message).toMatch(/no spot 3/);
    answers("edit_spot", () => (areas().splice(1, 1), { spots: structuredClone(areas()) }));
    expect(photo(await change({ action: "delete", index: 1, confirm: true }))).toMatchObject({ status: "not_taken", put_back: true });
    expect(areas()).toHaveLength(2);
    expect(photo(await change({ action: "delete", index: 2, confirm: true }))).toMatchObject({ status: "applied", spots: [{ index: 1 }] });
    expect(sent("edit_spot").every((p) => !("set" in p))).toBe(true);
  });

  it("passes on the plugin's refusal of a spot that changed, with nothing to put back", async () => {
    plugin.handlers.set("edit_spot", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], status: "skipped", reason: "spot 1 is not the one listed", read_back: lr.settings, ms: 1 } }));
    expect(photo(await change({ action: "delete", index: 1, confirm: true }))).toMatchObject({ status: "skipped" });
    expect(sent("apply_snapshot")).toEqual([]);
  });
});
