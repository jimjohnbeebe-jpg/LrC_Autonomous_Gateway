// Issue #373: a white balance that Lightroom only writes out, when Develop first opens a raw, is not listed as changed
// (docs\reports\phase11\PEOPLE-373.md "Run 8").

import type { Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";
import { RAW } from "../lab.js";

export const check: ParityCheck = {
  title: "a white balance that Lightroom only writes out is not listed as changed",
  issues: [373],
  run: async (kit) => {
    const uuid = (await kit.photos([RAW]))[0]!.uuid;
    await kit.step("a new raw opened in Develop: its white balance is not listed as changed", async () => {
      const read = async (): Promise<Json> => {
        const s = await kit.lab.settings(uuid);
        const { temperature = null, tint = null } = kit.map.fromSdk(s).settings;
        return { mode: s["WhiteBalance"], temperature, tint };
      };
      const before = await read();
      const answer = ((await kit.call("lr_apply_auto", { uuids: [uuid], tone: true }))["photos"] as Json[] | undefined)?.[0] ?? {};
      const after = await read();
      kit.finding("white balance before and after Develop opened the photo", { before, after });
      const changed = Object.keys((answer["changed"] as Json | undefined) ?? {});
      return {
        checks: { "the tones were changed": changed.length > 0, "the mode is as it was": before["mode"] === after["mode"], "temperature and tint are not listed": !changed.includes("temperature") && !changed.includes("tint") },
        detail: { before, after, answer },
      };
    });
  },
};
