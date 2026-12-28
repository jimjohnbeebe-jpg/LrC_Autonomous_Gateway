// `npm run edit:check -- region-color`'s steps (src/devtools/edit-check-region-color.ts) against the simulated Lightroom,
// so the harness is known to run before it meets the real one.

import { expect, it } from "vitest";
import { run } from "../src/devtools/edit-check-region-color.js";
import type { Step } from "../src/devtools/library-check.js";
import { addCopy, clean, client, lr, map, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

it("passes on the simulator", async () => {
  clean();
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid, addCopy(1, { Exposure2012: 0.5 })] });
  expect(steps.map((s) => [s.step, (s.detail as { wrong: string[]; seen: unknown }).wrong])).toEqual(steps.map((s) => [s.step, []]));
  expect(steps).toHaveLength(6);
});
