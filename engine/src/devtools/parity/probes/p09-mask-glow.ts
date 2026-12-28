// P9: how Lightroom stores a mask's Glow. Jim drags the slider once; the mask's stored fields before and after are compared.

import { components } from "../../../params/mask-table.js";
import type { ParityCheck } from "../check.js";
import { addMasks, moved, openInDevelop, RAW } from "../lab.js";

export const check: ParityCheck = {
  title: "how a mask's Glow is stored",
  issues: [348],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    const uuid = photo!.uuid;
    await addMasks(kit, uuid, [{ kind: "radial", geometry: { left: 0.3, top: 0.3, right: 0.7, bottom: 0.7, feather: 50 } }]);
    await openInDevelop(kit, uuid);
    const before = await kit.lab.settings(uuid);
    const [mask] = await kit.lab.table(uuid);
    if ((await kit.ask("In Develop, open Masking and click the mask named AVG Radial Gradient. Do its sliders include Glow?")) !== "y") return;
    await kit.ask("Drag that Glow slider once, to about the middle, and let go. Done?");
    await kit.step("what the mask stores", async () => {
      const [now] = await kit.lab.table(uuid);
      const change = moved(mask as Record<string, unknown>, now as Record<string, unknown>);
      kit.finding("fields of the mask that moved", change);
      kit.finding("fields of its part that moved", moved(components(mask!)[0] as Record<string, unknown>, components(now!)[0] as Record<string, unknown>));
      kit.finding("other settings that moved", Object.keys(moved(before, await kit.lab.settings(uuid))));
      await kit.lab.render(uuid, "glow");
      return { checks: { "something moved": Object.keys(change).length > 0 }, detail: null };
    });
  },
};
