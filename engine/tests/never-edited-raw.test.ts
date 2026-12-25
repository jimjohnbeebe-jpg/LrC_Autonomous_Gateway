// A raw for which Lightroom reports no Temperature or Tint (just imported here; also after a Reset): every edit tool
// refused it with PIPELINE_UNKNOWN (issue #309; docs\reports\phase11\DEVELOP-309.md "Run 1"). The settings are
// Lightroom's own, read in that run.

import { readFileSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { devOverrides } from "../src/mcp/index.js";
import { LOAD_WATCH, pipelineOf } from "../src/params/index.js";
import { ID, SHORT, clean, lr, manager, useSessionHarness } from "./helpers/session-harness.js";

const fresh = JSON.parse(readFileSync(new URL("./fixtures/fresh-raw-nef.json", import.meta.url), "utf8")) as { settings: Record<string, unknown> };

useSessionHarness();
beforeEach(() => {
  clean();
  lr.settings = structuredClone(fresh.settings);
});

it("is edited in a session and put back; a relative temperature is refused with the way to set one", async () => {
  expect(lr.settings).not.toHaveProperty("Temperature");
  const begun = await manager.begin({ max_passes: 4, intent_id: "test_plain" });
  expect(begun.json["target"]).toMatchObject({ pipeline: "raw", white_balance_unit: "kelvin" });
  const out = await manager.step({ session_id: ID, settings: { shadows: 20, temperature: 300 }, rationale: "open the shadows" });
  expect(out.json).toMatchObject({ applied: [{ name: "shadows", after: 20 }], refused: [{ name: "temperature", reason: expect.stringMatching(/just imported.*lr_set_develop_settings/) }] });
  expect(lr.history).toContain(`AVG ${SHORT} pass 1/4`);
  const end = await manager.end({ session_id: ID, outcome: "revert" });
  expect(end.json).toMatchObject({ ok: true, revert: { differing: [] } });
  expect(lr.settings).not.toHaveProperty("Temperature");
});

it("goes on when Lightroom reports the temperature after the first edit", async () => {
  await manager.begin({ max_passes: 4, intent_id: "test_plain" });
  await manager.step({ session_id: ID, settings: { shadows: 20 }, rationale: "open the shadows" });
  Object.assign(lr.settings, { Temperature: 5200, Tint: 8 });
  const out = await manager.step({ session_id: ID, settings: { temperature: 200 }, rationale: "warmer" });
  expect(out.json).toMatchObject({ applied: [{ name: "temperature", before: 5200, after: 5400 }] });
});

it("the plugin is told in hello how to tell that raw, by the engine's names only (Develop.lua stillLoading)", () => {
  expect(devOverrides({}).bridge.loadWatch).toBe(LOAD_WATCH);
  // The same photo to both: pipelineOf's raw without a temperature, and the wait's "none filled, profile not Embedded".
  expect(pipelineOf(fresh.settings)).toMatchObject({ pipeline: "raw", signals: { kelvin_temperature: false } });
  expect(LOAD_WATCH.filled.filter((k) => k in fresh.settings)).toEqual([]);
  expect(fresh.settings[LOAD_WATCH.profile]).not.toBe(LOAD_WATCH.rendered);
  const lua = (f: string) => readFileSync(new URL(`../../plugin/LrC-AVG.lrplugin/${f}`, import.meta.url), "utf8");
  for (const name of [...LOAD_WATCH.filled, LOAD_WATCH.profile]) expect(lua("Develop.lua")).not.toMatch(new RegExp(`["'.]${name}\\b`));
  for (const field of Object.keys(LOAD_WATCH)) expect(lua("Develop.lua")).toContain(`loadWatch.${field}`);
  expect(lua("Dispatch.lua")).toContain("Develop.watchLoads(payload.load_watch)");
});
