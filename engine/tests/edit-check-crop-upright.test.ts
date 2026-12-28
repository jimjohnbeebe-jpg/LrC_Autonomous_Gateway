// `npm run edit:check -- crop-upright`'s steps (src/devtools/edit-check-crop-upright.ts) against the simulated Lightroom, so the
// harness is known to run before it meets the real one.

import { beforeEach, expect, it } from "vitest";
import { run } from "../src/devtools/edit-check-crop-upright.js";
import type { Step } from "../src/devtools/library-check.js";
import { installCompare } from "./helpers/compare-sim.js";
import { luaize } from "./helpers/lightroom-sim.js";
import { installScene } from "./helpers/scene-sim.js";
import { addCopy, clean, client, lr, map, plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
let turned: string;
beforeEach(() => {
  clean();
  turned = addCopy(1);
  installCompare(plugin, lr);
  installScene((x, y) => 128 + 50 * Math.sin(x * 2.3) + 50 * Math.cos(y * 3.1 + x));
  plugin.handlers.set("rotate_photo", (p) => {
    lr.settingsOf(String(p["photo_uuid"]))["orientation"] = "BC";
    return { ok: true, payload: { uuid: p["photo_uuid"], before: "AB", after: "BC" } };
  });
  const create = plugin.handlers.get("create_snapshot")!;
  const snapshots: Array<{ id: string; name: string }> = [];
  const snapped = async (p: Record<string, unknown>, id: string) => {
    const made = (await create({ photo_uuid: p["photo_uuid"], name: p["snapshot_name"] }, id)) as { ok: true; payload: { snapshot_id: string } };
    const s = { id: made.payload.snapshot_id, name: String(p["snapshot_name"]) };
    snapshots.push(s);
    return s;
  };
  plugin.handlers.set("list_snapshots", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], snapshots } }));
  for (const name of ["set_develop_settings", "set_upright_guides"])
    plugin.handlers.set(name, async (p, id) => {
      const snapshot = await snapped(p, id);
      const s = lr.settingsOf(String(p["photo_uuid"]));
      const upright = name === "set_upright_guides";
      Object.assign(s, p["settings"], upright ? { PerspectiveUpright: 5, UprightTransform_5: "0.96,0.04,0,0,0.96,0,0,0,1" } : {});
      return { ok: true, payload: { uuid: p["photo_uuid"], status: "set", ...(upright ? { wrote: true, computed: true, attempts: 1 } : { direct: true }), snapshot, read_back: luaize(s), ms: 5 } };
    });
});

const go = async (): Promise<Step[]> => {
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid, turned] });
  return steps;
};
const wrong = (s: Step) => (s.detail as { wrong: string[] }).wrong;

it("passes on the simulator", async () => {
  const steps = await go();
  expect(steps.map((s) => [s.step, wrong(s)])).toEqual(steps.map((s) => [s.step, []]));
  expect(steps).toHaveLength(8);
}, 60_000);

it("fails when Lightroom shows another part of the photo than the one asked for", async () => {
  const real = plugin.handlers.get("export_preview")!;
  plugin.handlers.set("export_preview", (p, id) => {
    const s = lr.settingsOf(turned);
    const [left, right] = [s["CropLeft"], s["CropRight"]];
    if (p["photo_uuid"] !== turned || left === undefined || left === 0) return real(p, id);
    Object.assign(s, { CropLeft: 0, CropRight: Number(right) - Number(left) });
    return Promise.resolve(real(p, id)).finally(() => Object.assign(s, { CropLeft: left, CropRight: right }));
  });
  const steps = await go();
  expect(steps.filter((s) => !s.ok).map((s) => s.step)).toContain("turned JPEG: the crop shows the part that was asked for");
}, 60_000);
