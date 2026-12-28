import { RAW, pageSized, sessionSized } from "../../upkeep-check.js";
import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "a preview without a size: the settings page's, or the open session's",
  issues: [406],
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    await kit.step("outside a session", () => pageSized(kit, photo!));
    await kit.step("in a session at 1000 pixels", () => sessionSized(kit, photo!));
  },
};
