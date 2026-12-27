// `npm run smallitems:check`'s steps (engine\src\devtools\smallitems-check.ts, issues #357, #362, #368) against the
// simulated Lightroom, so the harness itself is known to run before it meets the real one.

import { expect, it } from "vitest";
import { LOOK_GROUPS, runSmallItems } from "../src/devtools/smallitems-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { HELP_TEXT } from "../src/mcp/defs-help.js";
import { installPresets, simAmount } from "./helpers/presets-sim.js";
import { addCopy, clean, client, lr, map, plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const run = async (): Promise<string[][]> => {
  const steps: Step[] = [];
  const others = [1, 2, 3, 4].map((n) => addCopy(n, { Contrast2012: 0 }));
  await runSmallItems({ client, map, tools, stamp: "2026-12-27T00-00-00", say: () => {}, steps }, { raw: lr.uuid, others: others.slice(0, 3), jpeg: others[3] as string });
  return steps.map((s) => (s.detail as { wrong: string[] }).wrong);
};

it("passes what the simulator can show; its photos are all raws, so nothing is left out for a JPEG", async () => {
  clean();
  lr.recordHistory = false;
  plugin.handlers.set("get_catalog_info", () => ({ ok: true, payload: { path: "D:\\Checks.lrcat", platform: "windows", record_history: false, features: [] } }));
  installPresets().presets.push({ name: "Punch", folder: "Color", scope: "lightroom", uuid: "U-PUNCH", settings: { ProcessVersion: "15.4", Contrast2012: 20, Vibrance: 10 } });
  Object.assign(simAmount, { plugin: "new", scales: true });
  expect(await run()).toEqual([[], [], ["the JPEG names what it could not take"]]);
  simAmount.scales = false;
  expect((await run())[0]).toContain("at least one preset was scaled at 50 and at 150");
});

it("copies the groups lr_help names", () => {
  expect(HELP_TEXT).toContain(`parameter_mask [${LOOK_GROUPS.map((g) => `"${g}"`).join(", ")}]`);
});
