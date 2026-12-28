// Question 6 of the parity test plan (issue #427): one color matched on two photos. A harness cannot find the same dress on
// Jim's own photos, so it uses one scene three times: a raw, the same raw with other colors, and its camera JPEG.

import { matchColor } from "../../../mcp/tools-match-color.js";
import { colorfulPlaces } from "../../edit-check-color-match.js";
import { openedSettings } from "../../edit-check.js";
import type { ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

export const check: ParityCheck = {
  title: "two photos after a color match",
  issues: [427],
  asks: true,
  run: async (kit) => {
    const [raw, other, jpeg] = await kit.photos(["20260907-_OZ80093.NEF", "20260907-_OZ80093.NEF", "20260907-_OZ80093.jpg"]);
    await openedSettings(kit, other!.uuid);
    await kit.lab.apply(other!.uuid, { Saturation: -40, Vibrance: 20 });
    const place = (await colorfulPlaces(kit.tools, raw!.uuid))[0];
    if (!place) throw new Error("no color was measured on the raw");
    const box = place.box;
    const out = await kit.tools.call(matchColor, { reference: { uuid: raw!.uuid, box }, photos: [other!, jpeg!].map((p) => ({ uuid: p.uuid, box })), tolerance: 2, max_renders: 6, lightness: true, range: 0.5 });
    kit.finding("photos", out.json["photos"]);
    if (!out.image) throw new Error("no picture came back");
    showPicture(kit, "color-match.jpg", out.image);
    await kit.ask('A picture opened: "reference", then "1 before", "1 after", "2 before", "2 after". Do both "after" pieces look the same color as the reference?');
  },
};
