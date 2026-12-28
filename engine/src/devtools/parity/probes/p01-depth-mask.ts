// P1 (issue #361): can a script make Lightroom generate a depth map for a depth range mask, tell that there is one, and
// is 0 still the nearest? Three ways, each on its own copy of a raw without a depth map: the mask written to the mask
// table and updateAISettings; LrDevelopController.createNewMask("rangeMask", "depth"); Lens Blur first, then the mask.
// On this photo the ground at the bottom is near and the hills are far.

import { correctionIds } from "../../../params/index.js";
import { sleep } from "../../batch-probe-lab.js";
import type { ParityCheck, Kit } from "../check.js";
import { addMasks, describe, moved, openInDevelop, overlap, RAW, spike, xray } from "../lab.js";

const NEAR = { depth_range: [0, 0, 0.3, 0.4] as [number, number, number, number] };
const FAR = { depth_range: [0.6, 0.7, 1, 1] as [number, number, number, number] };

async function look(kit: Kit, uuid: string, way: string, before: Record<string, unknown>): Promise<void> {
  const masks = await addMasks(kit, uuid, [{ kind: "depth_range", geometry: NEAR }, { kind: "depth_range", geometry: FAR }]);
  // A range part has no digest to wait for, so a depth map gets the time a sky mask takes.
  await sleep(15_000);
  const rest = await kit.lab.render(uuid, `${way}-rest`);
  const shapes = [];
  for (const [i, m] of masks.entries()) shapes.push((await xray(kit, uuid, m.id, rest, `${way}-${i === 0 ? "near" : "far"}`)).shape);
  const status = await kit.client.request("ai_status", { photo_uuids: [uuid] }, { timeoutMs: 60_000 });
  kit.finding(way, {
    near: shapes[0] && describe(shapes[0]),
    far: shapes[1] && describe(shapes[1]),
    near_far_overlap: shapes[0] && shapes[1] && overlap(shapes[0], shapes[1]),
    ai_edits: status.photos[0]?.edits,
    settings_that_moved: Object.keys(moved(before, await kit.lab.settings(uuid))),
  });
}

export const check: ParityCheck = {
  title: "a generated depth map for a depth range mask",
  issues: [361],
  run: async (kit) => {
    const [a, b, c] = await kit.photos([RAW, RAW, RAW]);
    await kit.step("the mask written, then updateAISettings", async () => {
      await look(kit, a!.uuid, "table", await kit.lab.settings(a!.uuid));
      return { checks: {}, detail: null };
    });
    await kit.step("createNewMask rangeMask depth", async () => {
      await openInDevelop(kit, b!.uuid);
      const before = await kit.lab.settings(b!.uuid);
      const answer = await spike(kit, "mask", { photo_uuid: b!.uuid, mask_type: "rangeMask", subtype: "depth" });
      await sleep(20_000);
      const now = await kit.lab.settings(b!.uuid);
      const made = await kit.lab.table(b!.uuid);
      kit.finding("createNewMask", { answer, masks_made: correctionIds(made).length, stored: made, settings_that_moved: Object.keys(moved(before, now)) });
      await look(kit, b!.uuid, "after createNewMask", before);
      return { checks: {}, detail: null };
    });
    await kit.step("Lens Blur first", async () => {
      const before = await kit.lab.settings(c!.uuid);
      const blur = await kit.call("lr_set_lens_blur", { uuids: [c!.uuid], active: true, amount: 50 });
      kit.finding("lens_blur", { answer: blur, settings_that_moved: moved(before, await kit.lab.settings(c!.uuid)) });
      await look(kit, c!.uuid, "after Lens Blur", before);
      return { checks: {}, detail: null };
    });
  },
};
