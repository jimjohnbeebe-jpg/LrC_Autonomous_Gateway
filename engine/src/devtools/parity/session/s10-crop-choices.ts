// Question 10 of the parity test plan (issue #363): one photo's crop choices around its subject. The subject is the head,
// measured on the photo with Lightroom's own Face Skin and Hair masks: an assumed box ended above Jim's chin, and a shape
// that held the box cut the face [handle: docs\reports\phase11\CROP-UPRIGHT-363.md "The second session"].

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { cropPhotos } from "../../../mcp/tools-crop.js";
import { GRID } from "../../batch-probe-measure.js";
import { Skip, type Kit, type ParityCheck } from "../check.js";
import { addMasks, xray } from "../lab.js";
import { showPicture } from "../show.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";
/** Added around the measured head: without it a strip of hair and an ear were outside by about 0.01 [handle: docs\reports\phase11\CROP-UPRIGHT-363.md "The second session"]. */
const MARGIN = 0.02;
type Box = { x: number; y: number; w: number; h: number };

/** The box around a shape (GRID x GRID), without the 1 % of it that lies farthest out on each side, which can be specks; null when it is empty. */
export function boxAround(shape: Uint8Array): Box | null {
  const all = shape.reduce((n, v) => n + v, 0);
  if (all === 0) return null;
  const span = (at: (i: number) => number): [number, number] => {
    const lines = new Array<number>(GRID).fill(0);
    shape.forEach((v, i) => v && lines[at(i)]!++);
    const reach = (from: number, by: number): number => {
      let [i, n] = [from, lines[from]!];
      while (n <= 0.01 * all && lines[i + by] !== undefined) n += lines[(i += by)]!;
      return i;
    };
    return [reach(0, 1) / GRID, (reach(GRID - 1, -1) + 1) / GRID];
  };
  const [[x, right], [y, bottom]] = [span((i) => i % GRID), span((i) => Math.floor(i / GRID))];
  return { x, y, w: right - x, h: bottom - y };
}

async function headOf(kit: Kit, uuid: string): Promise<Box> {
  const masks = await addMasks(kit, uuid, [{ kind: "people_face_skin" }, { kind: "people_hair" }]);
  const rest = await kit.lab.render(uuid, "head-rest");
  const head = new Uint8Array(GRID * GRID);
  for (const m of masks.filter((one) => one.computed)) (await xray(kit, uuid, m.id, rest, `head-${m.kind}`)).shape.forEach((v, i) => v && (head[i] = 1));
  const box = boxAround(head);
  if (!masks.some((m) => m.kind === "people_face_skin" && m.computed) || !box) throw new Error("Lightroom's Face Skin mask found no face, so the subject could not be measured");
  const [x, y] = [Math.max(0, box.x - MARGIN), Math.max(0, box.y - MARGIN)];
  return { x, y, w: Math.min(1, box.x + box.w + MARGIN) - x, h: Math.min(1, box.y + box.h + MARGIN) - y };
}

export const check: ParityCheck = {
  title: "crop choices for one photo",
  issues: [363],
  asks: true,
  run: async (kit) => {
    const own = existsSync(FOLDER) ? readdirSync(FOLDER).find((f) => /portrait/i.test(f)) : undefined;
    if (!own) throw new Skip(`no photo in ${FOLDER} with "portrait" in its name`);
    const [photo] = await kit.photos([path.join(FOLDER, own)]);
    const subject = await headOf(kit, photo!.uuid);
    const out = await kit.tools.call(cropPhotos, { items: [{ uuid: photo!.uuid, subject }], choices: ["4:5", "1:1", "16:9"] });
    kit.finding("choices", { file: own, subject, choices: out.json["choices"] });
    if (!out.image) throw new Error("no picture came back");
    showPicture(kit, "crop-choices.jpg", out.image);
    if ((await kit.ask("A picture opened: one photo in several shapes. Leave out a shape in a red frame. Is the head whole, hair and chin too, in every other one?")) === "n") throw new Error("Jim said no: a shape without a red frame cuts the head");
  },
};
