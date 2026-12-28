// P1 (issue #361): can a script make Lightroom generate a depth map for a depth range mask, tell that there is one, and
// is 0 still the nearest? Three ways, each on its own copy of a raw without a depth map: the mask written to the mask
// table and updateAISettings; LrDevelopController.createNewMask("rangeMask", "depth"); Lens Blur first, then the mask.
// On this photo the ground at the bottom is near and the hills are far.

import { correctionIds } from "../../../params/index.js";
import { sleep } from "../../batch-probe-lab.js";
import { components } from "../../../params/mask-table.js";
import type { ParityCheck, Kit } from "../check.js";
import { addMasks, describe, moved, openInDevelop, overlap, RAW, spike, xray } from "../lab.js";

const NEAR = { depth_range: [0, 0, 0.3, 0.4] as [number, number, number, number] };
const FAR = { depth_range: [0.6, 0.7, 1, 1] as [number, number, number, number] };

/** One mask made by Lightroom's own call: what it stored, and what it covers when darkened. */
async function native(kit: Kit, uuid: string, subtype: string): Promise<{ made: number; [k: string]: unknown }> {
  await openInDevelop(kit, uuid);
  const had = correctionIds(await kit.lab.table(uuid));
  const answer = await spike(kit, "mask", { photo_uuid: uuid, mask_type: "rangeMask", subtype });
  await sleep(10_000);
  const table = await kit.lab.table(uuid);
  const ids = correctionIds(table).filter((id) => !had.includes(id));
  if (!ids[0]) return { made: 0, answer };
  const rest = await kit.lab.render(uuid, `native-${subtype}-rest`);
  const seen = describe((await xray(kit, uuid, ids[0], rest, `native-${subtype}`)).shape);
  return { made: ids.length, answer, seen, stored: components(table.filter((e) => correctionIds([e])[0] === ids[0])[0]!) };
}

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
    stored: components((await kit.lab.table(uuid)).at(-1)!),
    ai_edits: status.photos[0]?.edits,
    settings_that_moved: Object.keys(moved(before, await kit.lab.settings(uuid))),
  });
}

export const check: ParityCheck = {
  title: "a generated depth map for a depth range mask",
  issues: [361],
  run: async (kit) => {
    const [a, b, c, d] = await kit.photos([RAW, RAW, RAW, RAW]);
    await kit.step("the mask written, then updateAISettings", async () => {
      await look(kit, a!.uuid, "table", await kit.lab.settings(a!.uuid));
      return { checks: {}, detail: null };
    });
    await kit.step("createNewMask, luminance as the control and then depth", async () => {
      const before = await kit.lab.settings(b!.uuid);
      // Lightroom makes a range only once a colour or tone is clicked, it seems: this control made none either.
      kit.finding("createNewMask luminance", await native(kit, b!.uuid, "luminance"));
      kit.finding("createNewMask depth", await native(kit, b!.uuid, "depth"));
      await look(kit, b!.uuid, "after createNewMask", before);
      return { checks: {}, detail: null };
    });
    await kit.step("Lens Blur first", async () => {
      const before = await kit.lab.settings(c!.uuid);
      const blur = await kit.call("lr_set_lens_blur", { uuids: [c!.uuid], active: true, amount: 50 });
      kit.finding("lens_blur", { answer: blur, settings_that_moved: moved(before, await kit.lab.settings(c!.uuid)) });
      await look(kit, c!.uuid, "after Lens Blur", before);
      kit.finding("after Lens Blur: createNewMask depth", await native(kit, c!.uuid, "depth"));
      return { checks: {}, detail: null };
    });
    await kit.step("Lens Blur, then the mask written while the photo is open in Develop", async () => {
      const before = await kit.lab.settings(d!.uuid);
      await kit.call("lr_set_lens_blur", { uuids: [d!.uuid], active: true, amount: 50 });
      await openInDevelop(kit, d!.uuid);
      await look(kit, d!.uuid, "after Lens Blur, open in Develop", before);
      await kit.call("lr_set_lens_blur", { uuids: [d!.uuid], active: false });
      await openInDevelop(kit, d!.uuid);
      const rest = await kit.lab.render(d!.uuid, "blur-off-rest");
      const seen = [];
      for (const [n, id] of correctionIds(await kit.lab.table(d!.uuid)).entries()) seen.push(describe((await xray(kit, d!.uuid, id, rest, `blur-off-${n}`)).shape));
      kit.finding("Lens Blur off again", { near: seen[0], far: seen[1], depth_map_kept: (await kit.lab.settings(d!.uuid))["DepthMapInfo"] !== undefined });
      return { checks: {}, detail: null };
    });
  },
};
