// P2 (issue #383): what ReshapeAmount does to the picture, on a raw and a JPEG, with the lens profile off and on, and
// whether it moves the crop or a mask. Pictures at 0, 50 and 100 are kept for a look; p02-reshape-slider asks which slider it is.

import { imageDiff } from "../../mask-copy-probe.js";
import type { ParityCheck } from "../check.js";
import { addMasks, describe, JPEG, moved, overlap, RAW, xray } from "../lab.js";

export const check: ParityCheck = {
  title: "what ReshapeAmount does to the picture, the crop and a mask",
  issues: [383],
  run: async (kit) => {
    const photos = await kit.photos([RAW, JPEG]);
    for (const [i, what] of ["raw", "JPEG"].entries()) {
      const uuid = photos[i]!.uuid;
      for (const profile of [0, 1]) {
        await kit.step(`${what}, lens profile ${profile}`, async () => {
          await kit.lab.apply(uuid, { ReshapeAmount: 0, LensProfileEnable: profile });
          const start = await kit.lab.settings(uuid);
          const at0 = await kit.lab.render(uuid, `${what}-profile${profile}-0`);
          const seen: Record<string, unknown> = {};
          for (const amount of [50, 100]) {
            await kit.lab.apply(uuid, { ReshapeAmount: amount });
            seen[amount] = { difference: await imageDiff(at0, await kit.lab.render(uuid, `${what}-profile${profile}-${amount}`)), moved: moved(start, await kit.lab.settings(uuid)) };
          }
          kit.finding(`${what}, lens profile ${profile}`, seen);
          return { checks: {}, detail: null };
        });
      }
    }
    await kit.step("a crop and a mask", async () => {
      const uuid = photos[0]!.uuid;
      await kit.lab.apply(uuid, { ReshapeAmount: 0, CropLeft: 0.1, CropRight: 0.9, CropTop: 0.1, CropBottom: 0.9 });
      const [mask] = await addMasks(kit, uuid, [{ kind: "radial", geometry: { left: 0.05, top: 0.05, right: 0.35, bottom: 0.35, feather: 20 } }]);
      const start = await kit.lab.settings(uuid);
      const before = await xray(kit, uuid, mask!.id, await kit.lab.render(uuid, "mask-0-rest"), "mask-0");
      await kit.lab.apply(uuid, { ReshapeAmount: 100 });
      const after = await xray(kit, uuid, mask!.id, await kit.lab.render(uuid, "mask-100-rest"), "mask-100");
      kit.finding("a crop and a mask, 0 to 100", { settings_moved: moved(start, await kit.lab.settings(uuid)), mask_before: describe(before.shape), mask_after: describe(after.shape), mask_overlap: overlap(before.shape, after.shape) });
      return { checks: {}, detail: null };
    });
  },
};
