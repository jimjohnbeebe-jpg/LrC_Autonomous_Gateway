// Question 11 of the parity test plan (issue #364): the guides lr_set_upright_guides suggests itself, on every building in the
// folder. All fitting photos are tried and named: on 2026-12-30 only the first file by name was. Whether a building stands
// upright afterwards is measured; Jim is asked once, on the first one, as he wants no repeated questions [stated: Jim, 2026-12-30].

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setUprightGuides } from "../../../mcp/tools-upright.js";
import { findCorrections } from "../../../metrics/index.js";
import type { UprightGuide } from "../../../params/index.js";
import { contactSheet } from "../../../preview/index.js";
import { Skip, type Kit, type ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";
/** Sideways per down that still counts as upright: 0.6 degrees [inference]. */
const UPRIGHT = 0.01;
type Row = { status: string; reason?: string; guides?: UprightGuide[] };
type Look = { why: string | null; sheet?: Buffer };

/** The greatest slope of the walls the finder is sure of, 0 when it calls them straight; null when it is not sure. */
async function leanOf(jpeg: Buffer, { width, height }: { width: number; height: number }): Promise<number | null> {
  const { verticals, no_verticals } = await findCorrections(jpeg);
  if (no_verticals?.why === "straight") return 0;
  return verticals ? Math.max(...verticals.lines.map((l) => Math.abs(((l.x2 - l.x1) * width) / ((l.y2 - l.y1) * height)))) : null;
}

/** One photo: what is wrong with the answer, or null, and the sheet before and after when guides were set. */
async function look(kit: Kit, file: string, uuid: string): Promise<Look> {
  const found = await kit.tools.call(setUprightGuides, { uuids: [uuid], suggest: true });
  const row = (found.json["photos"] as Row[])[0];
  kit.finding(file, { photo: row, failed: found.json["failed"] });
  if (!row || !found.image) return { why: "the suggestion failed" };
  // Lines to pick two from are for whoever talks to the user; here they only have to be there.
  if (row.status !== "suggested" || !row.guides) return { why: ["pick_two", "straight"].includes(row.status) ? null : `no lines: ${row.reason ?? row.status}` };
  const set = await kit.tools.call(setUprightGuides, { items: [{ uuid, guides: row.guides }] });
  const after = await kit.previews.render({ longEdge: 1600, quality: 85, photoUuid: uuid });
  const lean = await leanOf(after.jpeg, after);
  kit.finding(`${file}, after`, { lean, photos: set.json["photos"] });
  const sheet = await contactSheet([{ image: found.image, label: "LINES FOUND" }, { image: after.jpeg, label: "AFTER" }], { longEdge: 1600, quality: 85 });
  return { why: (set.json["photos"] as Row[])[0]?.status !== "set" ? "the guides were not set" : lean !== null && lean > UPRIGHT ? `it still leans, by ${lean.toFixed(3)}` : null, sheet: sheet.jpeg };
}

export const check: ParityCheck = {
  title: "every building after the suggested guides",
  issues: [364],
  asks: true,
  run: async (kit) => {
    const files = existsSync(FOLDER) ? readdirSync(FOLDER).filter((f) => /building|wall|house|tower/i.test(f) && !/\.xmp$/i.test(f)).sort() : [];
    if (files.length === 0) throw new Skip(`no photo in ${FOLDER} with "building", "wall", "house" or "tower" in its name`);
    const photos = await kit.photos(files.map((f) => path.join(FOLDER, f)));
    const bad: string[] = [];
    let asked = false;
    for (const [i, file] of files.entries()) {
      const { why, sheet } = await look(kit, file, photos[i]!.uuid);
      if (why) bad.push(`${file}: ${why}`);
      if (!sheet || asked) continue;
      asked = true;
      showPicture(kit, "suggested-guides.jpg", sheet);
      if ((await kit.ask(`A picture opened: ${file} with the two lines the tool found, and "AFTER". Does the building look upright in "AFTER"?`)) === "n") bad.push(`${file}: Jim said it does not look upright`);
    }
    if (!asked) bad.push("the tool was sure of no building, so none was set");
    if (bad.length > 0) throw new Error(bad.join("; "));
  },
};
