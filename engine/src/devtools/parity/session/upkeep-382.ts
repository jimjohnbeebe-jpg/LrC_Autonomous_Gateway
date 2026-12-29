import type { ParityCheck } from "../check.js";
import { statusFiles } from "../../upkeep-check.js";

export const check: ParityCheck = {
  title: "Lightroom's own system report beside status.txt",
  issues: [382],
  asks: true,
  run: async (kit) => {
    await kit.step("the Status menu item saves both files", async () => {
      const since = Date.now();
      await kit.ask("In Lightroom choose File > Plug-in Extras > LrC-AVG - Status and leave its window open. Is it there?");
      const seen = statusFiles(since);
      const told = await kit.ask("Does the window name system-info.txt and say to read it before you share it?");
      // Lightroom may not answer the next part, nor the clean-up, while the window is open.
      await kit.ask("Click OK in the Status window. Is it closed?");
      return { ...seen, checks: { ...seen.checks, "the window says so": told === "y" } };
    });
  },
};
