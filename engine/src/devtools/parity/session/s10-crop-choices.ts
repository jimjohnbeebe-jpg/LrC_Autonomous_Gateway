// Question 10 of the parity test plan (issue #363): one photo's crop choices around its subject.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { cropPhotos } from "../../../mcp/tools-crop.js";
import type { ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";
/** Where the subject is taken to be: a harness cannot see it, so the middle of the upper half, where a portrait's head is [inference]. */
const HEAD = { x: 0.35, y: 0.1, w: 0.3, h: 0.45 };

export const check: ParityCheck = {
  title: "crop choices for one photo",
  issues: [363],
  asks: true,
  run: async (kit) => {
    const own = existsSync(FOLDER) ? readdirSync(FOLDER).find((f) => /portrait/i.test(f)) : undefined;
    const [photo] = await kit.photos([own ? path.join(FOLDER, own) : "20260907-_OZ80093.NEF"]);
    const out = await kit.tools.call(cropPhotos, { items: [{ uuid: photo!.uuid, subject: HEAD }], choices: ["4:5", "1:1", "16:9"] });
    kit.finding("choices", { file: own ?? "the fixture", choices: out.json["choices"] });
    if (!out.image) throw new Error("no picture came back");
    showPicture(kit, "crop-choices.jpg", out.image);
    await kit.ask('A picture opened: the photo now ("NOW"), then "4:5", "1:1" and "16:9". The subject was taken to be in the middle of the upper half. A shape in a red frame says itself that it cuts the subject, so leave it out. Is what stands there whole in every shape without a red frame?');
  },
};
