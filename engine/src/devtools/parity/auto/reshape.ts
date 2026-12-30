// Issue #383: Reshape through lr_set_develop_settings: written without opening the photo, seen in the picture, taken back,
// and refused outside 0 to 100.

import { imageDiff } from "../../mask-copy-probe.js";
import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "Reshape by lr_set_develop_settings",
  issues: [383],
  run: async (kit) => {
    const uuid = (await kit.photos(["20260906-_OZ80005.NEF"]))[0]!.uuid;
    const set = (ReshapeAmount: number) => kit.call("lr_set_develop_settings", { uuids: [uuid], settings: { ReshapeAmount } });
    const stored = async (): Promise<unknown> => (await kit.lab.settings(uuid))["ReshapeAmount"] ?? 0;
    const plain = await kit.lab.render(uuid, "reshape-0");
    await kit.step("50", async () => {
      const answer = await set(50);
      const diff = await imageDiff(plain, await kit.lab.render(uuid, "reshape-50"));
      return { checks: { "stored": (await stored()) === 50, "the photo was not opened for it": !/unranged/.test(JSON.stringify(answer)), "the picture changed": diff.max > 20 }, detail: { answer, diff } };
    });
    await kit.step("101 is refused", async () => {
      const answer = await set(101);
      return { checks: { "nothing was written": (await stored()) === 50, "it says the range": /0 to 100/.test(JSON.stringify(answer)) }, detail: answer };
    });
    await kit.step("0 again", async () => {
      const answer = await set(0);
      const diff = await imageDiff(plain, await kit.lab.render(uuid, "reshape-0-again"));
      return { checks: { "stored": (await stored()) === 0, "the picture from before": diff.mean < 0.5 }, detail: { answer, diff } };
    });
  },
};
