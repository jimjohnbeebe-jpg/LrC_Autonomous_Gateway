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
  const again = addCopy(2, { PointColors: [] });
  const { colors } = useColorSim();
  for (const uuid of [jpeg, again]) colors.set(uuid, [10, 45, 45]);
  const create = plugin.handlers.get("create_snapshot")!;
  const snapshots: Array<{ id: string; name: string; of: unknown }> = [];
  plugin.handlers.set("create_snapshot", async (p, id) => {
    const made = await create(p, id);
    if (typeof made === "object" && made.ok) snapshots.push({ id: (made.payload as { snapshot_id: string }).snapshot_id, name: String(p["name"]), of: p["photo_uuid"] });
    return made;
  });
  plugin.handlers.set("list_snapshots", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], snapshots: snapshots.filter((s) => s.of === p["photo_uuid"]).map(({ id, name }) => ({ id, name })) } }));
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid, jpeg, again] });
  expect(steps.map((s) => [s.step, (s.detail as { wrong: string[]; seen: unknown }).wrong])).toEqual(steps.map((s) => [s.step, []]));
  expect(steps).toHaveLength(5);
});
