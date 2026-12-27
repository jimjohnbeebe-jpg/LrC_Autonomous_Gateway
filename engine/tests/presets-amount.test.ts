// lr_apply_preset `amount` (issue #357; presets\amount.ts) against the fake plugin (helpers\presets-sim.ts).

import { beforeEach, describe, expect, it } from "vitest";
import type { Tools } from "../src/mcp/index.js";
import { amountEffect } from "../src/presets/amount.js";
import { installPresets, newTools, simAmount } from "./helpers/presets-sim.js";
import { lr, plugin, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();
let tools: Tools;
beforeEach(() => {
  installPresets();
  Object.assign(simAmount, { plugin: "new", scales: true });
  lr.settings["Exposure2012"] = 0;
  tools = newTools();
});
const writes = () => plugin.received.filter((r) => r.name === "apply_preset" && r.payload["photo_uuid"] !== "");
const first = (json: Record<string, unknown>) => (json["applied"] as Array<Record<string, unknown>>)[0];

describe("lr_apply_preset: amount", () => {
  it("sends the amount and shows the scaled settings", async () => {
    const { json } = await tools.applyPreset({ preset_uuid: "P-1", uuids: ["SIM-UUID"], amount: 50 });
    expect(writes()[0]?.payload).toMatchObject({ amount: 50 });
    expect(first(json)).toMatchObject({ before: { exposure: 0 }, after: { exposure: 0.2 }, amount: { amount: 50, effect: "scaled" } });
    expect(json["amount_note"]).toBeUndefined();
  });

  it("names a preset Lightroom did not scale, never reporting it as scaled", async () => {
    simAmount.scales = false;
    const { json } = await tools.applyPreset({ preset_uuid: "P-1", uuids: ["SIM-UUID"], amount: 50 });
    expect(first(json)).toMatchObject({ after: { exposure: 0.4 }, amount: { effect: "not_scaled" } });
    expect(json["amount_note"]).toMatch(/ignored the amount for "Warm v1"/);
  });

  it("does not warn at 100, where the preset's own values are what was asked for", async () => {
    const { json } = await tools.applyPreset({ preset_uuid: "P-1", uuids: ["SIM-UUID"], amount: 100 });
    expect(first(json)).toMatchObject({ after: { exposure: 0.4 }, amount: { amount: 100, effect: "scaled" } });
    expect(json["amount_note"]).toBeUndefined();
  });

  it("applies as saved without an amount, whatever the last one was", async () => {
    await tools.applyPreset({ preset_uuid: "P-1", uuids: ["SIM-UUID"], amount: 150 });
    lr.settings["Exposure2012"] = 0;
    const { json } = await tools.applyPreset({ preset_uuid: "P-1", uuids: ["SIM-UUID"] });
    expect(first(json)).toMatchObject({ after: { exposure: 0.4 } });
    expect(first(json)?.["amount"]).toBeUndefined();
  });

  it("asks an older plugin nothing new without an amount", async () => {
    simAmount.plugin = "old";
    const { json } = await tools.applyPreset({ preset_uuid: "P-1", uuids: ["SIM-UUID"] });
    expect(first(json)).toMatchObject({ after: { exposure: 0.4 } });
    expect(plugin.received.filter((r) => r.name === "apply_preset")).toHaveLength(1);
  });

  it("refuses an older plugin, which would apply at full strength, before the snapshot", async () => {
    simAmount.plugin = "old";
    await expect(tools.applyPreset({ preset_uuid: "P-1", uuids: ["SIM-UUID"], amount: 50 })).rejects.toMatchObject({ code: "PLUGIN_TOO_OLD" });
    expect(writes()).toEqual([]);
    expect(plugin.received.filter((r) => r.name === "create_snapshot")).toEqual([]);
  });
});

describe("amountEffect", () => {
  const zero = { a: 0, b: 0 };
  it("goes by the settings that can tell", () => {
    expect(amountEffect(150, { a: 10, b: 20 }, zero, { a: 15, b: 20 })).toEqual({ amount: 150, effect: "scaled", at_full_strength: ["b"] });
    expect(amountEffect(0, { a: 10 }, zero, { a: 0 }).effect).toBe("scaled");
    expect(amountEffect(50, { a: 10 }, zero, { a: 0 }).effect).toBe("unknown"); // Lightroom left it alone
    expect(amountEffect(50, { a: 0, c: "x" }, zero, { a: 0, c: "x" }).effect).toBe("unknown");
    expect(amountEffect(50, { a: 10 }, zero, { a: 10 }).effect).toBe("not_scaled");
  });
});
