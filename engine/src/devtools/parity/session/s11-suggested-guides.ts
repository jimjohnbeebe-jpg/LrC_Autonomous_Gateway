// Question 11 of the parity test plan (issue #364): a building after the guides lr_set_upright_guides suggested itself.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setUprightGuides } from "../../../mcp/tools-upright.js";
import type { UprightGuide } from "../../../params/index.js";
import { contactSheet } from "../../../preview/index.js";
import { Skip, type ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";

export const check: ParityCheck = {
  title: "a building after the suggested guides",
  issues: [364],
  asks: true,
  run: async (kit) => {
    const own = existsSync(FOLDER) ? readdirSync(FOLDER).find((f) => /building|wall|house|tower/i.test(f)) : undefined;
    if (!own) throw new Skip(`no photo in ${FOLDER} with "building", "wall", "house" or "tower" in its name`);
    const uuid = (await kit.photos([path.join(FOLDER, own)]))[0]!.uuid;
    const found = await kit.tools.call(setUprightGuides, { uuids: [uuid], suggest: true });
    const uncertain = found.json["uncertain_items"] !== undefined;
    const items = (found.json["uncertain_items"] ?? found.json["items"]) as Array<{ uuid: string; guides: UprightGuide[] }>;
    kit.finding("suggested", { file: own, photos: found.json["photos"], failed: found.json["failed"] });
    if (items.length === 0 || !found.image) throw new Skip(`no leaning walls were found on ${own}: ${String((found.json["photos"] as Array<{ reason?: string }>)[0]?.reason ?? "no reason given")}`);
    if (uncertain) {
      // As the tool asks: nothing uncertain is set before the user has seen the lines.
      showPicture(kit, "uncertain-guides.jpg", found.image);
      if ((await kit.ask("A picture opened with two cyan lines the tool is not sure of. Do both lie on walls or window columns of a building?")) !== "y") return;
    }
    const set = await kit.tools.call(setUprightGuides, { items });
    kit.finding("set", set.json["photos"]);
    const after = await kit.previews.render({ longEdge: 1600, quality: 85, photoUuid: uuid });
    const sheet = await contactSheet([{ image: found.image, label: "LINES FOUND" }, { image: after.jpeg, label: "AFTER" }], { longEdge: 1600, quality: 85 });
    showPicture(kit, "suggested-guides.jpg", sheet.jpeg);
    await kit.ask('A picture opened: the photo with the lines that were found ("LINES FOUND") and after ("AFTER"). Are the walls straight in "AFTER"?');
  },
};
