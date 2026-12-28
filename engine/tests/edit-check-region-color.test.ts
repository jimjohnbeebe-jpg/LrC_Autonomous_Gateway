// `npm run edit:check -- region-color`'s steps (src/devtools/edit-check-region-color.ts) against the simulated Lightroom,
// so the harness is known to run before it meets the real one.

import { expect, it } from "vitest";
import { run } from "../src/devtools/edit-check-region-color.js";
import type { Step } from "../src/devtools/library-check.js";
import { addCopy, clean, client, lr, map, plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

it("passes on the simulator", async () => {
  clean();
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid, addCopy(1, { Exposure2012: 0.5 })] });
  expect(steps.map((s) => [s.step, (s.detail as { wrong: string[]; seen: unknown }).wrong])).toEqual(steps.map((s) => [s.step, []]));
  expect(steps).toHaveLength(7);
});

it("fails when a revert leaves the white balance changed", async () => {
  clean();
  const apply = plugin.handlers.get("apply_snapshot")!;
  plugin.handlers.set("apply_snapshot", async (p, id) => {
    const temperature = lr.settings["Temperature"];
    await apply(p, id);
    lr.settings["Temperature"] = temperature;
    return { ok: true, payload: { uuid: lr.uuid, ms: 1, read_back: structuredClone(lr.settings) } };
  });
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid, addCopy(1)] });
  const revert = steps.find((s) => s.step.includes("session's revert"));
  expect(revert?.ok).toBe(false);
  expect(JSON.stringify(revert?.detail)).toContain("Temperature");
});
