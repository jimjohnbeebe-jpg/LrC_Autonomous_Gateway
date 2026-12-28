// Issue #422, Jim's look: Super Resolution at 100 %.

import type { Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "Super Resolution at 100 %",
  issues: [422],
  asks: true,
  run: async (kit) => {
    const uuid = (await kit.photos(["20260906-_OZ80005.NEF"]))[0]!.uuid;
    let on = false;
    await kit.step("Super Resolution on", async () => {
      const answer = await kit.call("lr_set_enhance", { uuids: [uuid], option: "super_resolution", active: true });
      on = (answer["photos"] as Json[] | undefined)?.[0]?.["status"] === "applied";
      return { checks: { applied: on }, detail: answer };
    });
    if (!on) return;
    await kit.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    await kit.ask("In Develop, click the photo to zoom to 100 % and look at fine detail. Is it clean, without artifacts?");
  },
};
