// `npm run edit:check -- user-moves`'s steps (src/devtools/edit-check-user-moves.ts) against the simulated Lightroom,
// so the harness is known to run before it meets the real one.

import { expect, it } from "vitest";
import { run } from "../src/devtools/edit-check-user-moves.js";
import type { Step } from "../src/devtools/library-check.js";
import { clean, client, lr, map, plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

it("passes on the simulator", async () => {
  clean();
  // Edit > Undo and Redo of the last step, which is the contrast the check wrote.
  const contrast = lr.settings["Contrast2012"];
  plugin.handlers.set("undo_last_step", () => ((lr.settings["Contrast2012"] = contrast), { ok: true, payload: { undone: true, can_undo: true } }));
  plugin.handlers.set("redo_last_step", () => ((lr.settings["Contrast2012"] = 37), { ok: true, payload: { redone: true, can_redo: false } }));
  const stamp: Record<string, string> = { aiScore: "", aiReason: "", avgSession: "", avgLook: "", avgDate: "" };
  plugin.handlers.set("set_plugin_metadata", (p) => ({ ok: true, payload: { uuid: lr.uuid, filename: "a.NEF", before: { ...stamp }, after: Object.assign(stamp, p["fields"]) } }));
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid] });
  expect(steps.map((s) => [s.step, (s.detail as { wrong: string[]; seen: unknown }).wrong])).toEqual(steps.map((s) => [s.step, []]));
  expect(steps).toHaveLength(6);
});
