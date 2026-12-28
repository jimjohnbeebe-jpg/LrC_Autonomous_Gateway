// `npm run edit:check -- color-match`'s steps (src/devtools/edit-check-color-match.ts) against the simulated Lightroom,
// so the harness is known to run before it meets the real one.

import { expect, it } from "vitest";
import { run } from "../src/devtools/edit-check-color-match.js";
import type { Step } from "../src/devtools/library-check.js";
import { useColorSim } from "./helpers/color-sim.js";
import { addCopy, clean, client, lr, map, plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

it("passes on the simulator", async () => {
  clean();
  const jpeg = addCopy(1, { PointColors: [] });
  useColorSim().colors.set(jpeg, [10, 45, 45]);
  const create = plugin.handlers.get("create_snapshot")!;
  const snapshots: Array<{ id: string; name: string }> = [];
  plugin.handlers.set("create_snapshot", async (p, id) => {
    const made = await create(p, id);
    if (typeof made === "object" && made.ok) snapshots.push({ id: (made.payload as { snapshot_id: string }).snapshot_id, name: String(p["name"]) });
    return made;
  });
  plugin.handlers.set("list_snapshots", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], snapshots } }));
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid, jpeg] });
  expect(steps.map((s) => [s.step, (s.detail as { wrong: string[]; seen: unknown }).wrong])).toEqual(steps.map((s) => [s.step, []]));
  expect(steps).toHaveLength(3);
});
