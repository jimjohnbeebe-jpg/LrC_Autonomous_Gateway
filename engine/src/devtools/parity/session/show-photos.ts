// What `npm run show:check` cannot see: whether the screen shows what lr_show_photos was asked for (GitHub issue #358).

import type { Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";

const LOOKS: ReadonlyArray<[args: Json, question: string]> = [
  [{ view: "survey" }, "Does the Library show the two photos side by side, large?"],
  [{ view: "loupe", zoom: "100" }, "Does the Library show one photo, zoomed in to 1:1?"],
  [{ view: "before_after" }, "Does Develop show one photo twice, before on the left and after on the right?"],
  [{ view: "develop", panel: "exposure" }, "Does Develop show one photo, and is the panel with the Exposure slider open?"],
];

export const check: ParityCheck = {
  title: "the screen after \"show me\": views, zoom, before and after, a slider's panel",
  issues: [358],
  asks: true,
  run: async (kit) => {
    const photos = await kit.photos(["20260907-_OZ80093.NEF", "20260907-_OZ80099.NEF"]);
    const uuids = photos.map((p) => p.uuid);
    // So that before and after differ to the eye.
    await kit.call("lr_set_develop_settings", { uuids: [uuids[0]], settings: { exposure: 1.5 } });
    for (const [args, question] of LOOKS) {
      await kit.step(question, async () => {
        const detail = await kit.call("lr_show_photos", { uuids: args["view"] === "survey" ? uuids : [uuids[0]], ...args });
        const seen = await kit.ask(question);
        return { checks: { "no refusal": detail["code"] === undefined, "Jim sees it": seen === "y" }, detail: { detail, seen } };
      });
    }
  },
};
