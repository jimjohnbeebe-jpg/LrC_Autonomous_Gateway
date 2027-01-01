// `npm run edit:check -- reset`'s steps (src/devtools/edit-check-reset.ts) against the simulated Lightroom, so the
// harness is known to run before it meets the real one.

import { expect, it } from "vitest";
import { run } from "../src/devtools/edit-check-reset.js";
import type { Step } from "../src/devtools/library-check.js";
import { installDevelop } from "./helpers/develop-sim.js";
import { SimScreen } from "./helpers/lightroom-sim-show.js";
import { clean, client, lr, map, plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

it("passes on the simulator", async () => {
  clean();
  installDevelop(plugin, lr);
  new SimScreen(lr, plugin);
  const reset = plugin.handlers.get("reset_develop")!;
  plugin.handlers.set("reset_develop", (p, id) => {
    Object.assign(lr.settingsOf(String(p["photo_uuid"])), { CropLeft: 0, CropTop: 0, CropRight: 1, CropBottom: 1, CropAngle: 0 });
    return reset(p, id);
  });
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid] });
  expect(steps).toHaveLength(9);
  // The simulator does not find a copy made this way again, so the five steps on one stop there; those on the photo itself run to the end.
  const stopped = (s: Step) => JSON.stringify(s.detail).match(/NOT_SHOWING|no photo in the catalog/) !== null;
  expect(steps.filter(stopped).map((s) => s.step.slice(0, 10))).toEqual(Array(5).fill("a new copy"));
  expect(steps.filter((s) => !s.ok && !stopped(s))).toEqual([]);
});
