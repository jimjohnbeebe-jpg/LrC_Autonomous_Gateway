// P2 (issue #383), the part that needs Jim: which slider of the Develop module ReshapeAmount is.
// Answered: Projection, in the Transform panel [stated: Jim, 2026-12-29].

import type { ParityCheck } from "../check.js";
import { openInDevelop, RAW } from "../lab.js";

export const check: ParityCheck = {
  title: "which slider ReshapeAmount is",
  issues: [383],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    await kit.lab.apply(photo!.uuid, { ReshapeAmount: 37 });
    await openInDevelop(kit, photo!.uuid);
    await kit.ask("In Develop, open the Lens Corrections panel, both tabs (Profile and Manual). Does a slider there show 37?");
    await kit.ask("Open the Transform panel. Does a slider there show 37?");
  },
};
