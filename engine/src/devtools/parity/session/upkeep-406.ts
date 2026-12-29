import { RAW, pageSized } from "../../upkeep-check.js";
import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "the preview size of the settings page",
  issues: [406],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    for (const size of [1000, 1600]) {
      await kit.step(`the page at ${size}`, async () => {
        await kit.ask(`In File > Plug-in Manager, LrC-AVG, type ${size} in "Long edge, pixels" and click Done straight away, without a click elsewhere. Is it done?`);
        return pageSized(kit, photo!, size);
      });
    }
  },
};
