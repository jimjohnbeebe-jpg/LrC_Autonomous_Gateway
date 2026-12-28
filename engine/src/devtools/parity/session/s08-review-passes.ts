// Question 8 of the parity test plan (issue #407): the sheet of an edit's passes, then a mix of two of them.

import type { ToolOutput } from "../../../mcp/index.js";
import type { ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

export const check: ParityCheck = {
  title: "a sheet of earlier passes, then a mix of two",
  issues: [407],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos(["20260907-_OZ80093.NEF"]);
    await kit.client.request("select_photo", { uuid: photo!.uuid, in_develop: true }, { timeoutMs: 60_000 });
    const begun = await kit.tools.beginSession({ return_image: "none", max_passes: 6, guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const session_id = String(begun.json["session_id"]);
    const step = (args: Omit<Parameters<typeof kit.tools.step>[0], "session_id" | "rationale" | "return_image">) => kit.tools.step({ session_id, rationale: "test session", return_image: "none", ...args });
    const sheet = async (name: string, versions?: Parameters<typeof kit.tools.reviewRenders>[0]["versions"]): Promise<ToolOutput> => {
      const out = await kit.tools.reviewRenders({ session_id, versions });
      if (!out.image) throw new Error("the sheet has no picture");
      showPicture(kit, name, out.image);
      return out;
    };
    try {
      await step({ settings: { temperature: 1400, saturation: 20 } });
      await step({ settings: { temperature: -900, saturation: -30, exposure: 0.6, contrast: 20 } });
      await sheet("passes.jpg");
      await kit.ask("A picture with four versions opened: original, pass 0, pass 1 (warm, strong color) and pass 2 (cooler, brighter). Is the right picture above each label?");
      await step({ from_passes: [{ pass: 1, take: ["color"] }, { pass: 2, take: ["tone"] }] });
      await sheet("mix.jpg", [{ pass: 1 }, { pass: 2 }, { pass: 3 }]);
      await kit.ask("A second picture opened. Does pass 3 have the warm color of pass 1 and the brightness of pass 2?");
    } finally {
      await kit.tools.endSession({ session_id, outcome: "revert" });
    }
  },
};
