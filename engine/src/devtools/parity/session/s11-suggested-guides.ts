// Question 11 of the parity test plan (issue #364): every building in the folder after the guides lr_set_upright_guides
// suggested itself. All fitting photos are tried and named, and a no of Jim's fails the check: on 2026-12-30 only the first
// file by name was, and a photo without lines counted as skipped.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setUprightGuides } from "../../../mcp/tools-upright.js";
import type { UprightGuide } from "../../../params/index.js";
import { contactSheet } from "../../../preview/index.js";
import { Skip, type Kit, type ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";
type Row = { status: string; reason?: string; guides?: UprightGuide[]; lines?: Array<UprightGuide & { line: string }> };

/** The two lines Jim says yes to first, as he would name two letters to Claude; null when he does not find two. */
async function picked(kit: Kit, file: string, lines: NonNullable<Row["lines"]>): Promise<UprightGuide[] | null> {
  kit.say(`${file}: the tool is not sure, and gives every line a letter. Choose ONE building in your mind. Two lines on its walls or window columns are needed.`);
  const two: UprightGuide[] = [];
  for (const { line, ...guide } of lines) {
    if ((await kit.ask(`${file}: is line ${line} on a wall or a window column of that building${two.length === 1 ? ", and far from the one you took" : ""}?`)) === "y") two.push(guide);
    if (two.length === 2) return two;
  }
  return null;
}

/** What is wrong with the suggestion for one photo, or null. */
async function look(kit: Kit, file: string, uuid: string): Promise<string | null> {
  const found = await kit.tools.call(setUprightGuides, { uuids: [uuid], suggest: true });
  const row = (found.json["photos"] as Row[])[0];
  kit.finding(file, { photo: row, failed: found.json["failed"] });
  if (!row || !found.image) return "the suggestion failed";
  const name = path.parse(file).name;
  showPicture(kit, `${name}-lines.jpg`, found.image);
  if (row.status === "straight") return (await kit.ask(`${file}: a picture opened. The tool says its walls are already straight. Are they?`)) === "n" ? "said to be straight, and is not" : null;
  let guides: UprightGuide[] | null = null;
  if (row.status === "suggested") {
    if ((await kit.ask(`${file}: a picture opened with the two lines the tool is sure of. Do both lie on walls or window columns?`)) === "n") return "sure of lines that are not on walls";
    guides = row.guides!;
  } else if (row.status === "pick_two") guides = await picked(kit, file, row.lines!);
  if (!guides) return row.status === "pick_two" ? "no two of its lines lie on one building" : `no lines: ${row.reason ?? row.status}`;
  const set = await kit.tools.call(setUprightGuides, { items: [{ uuid, guides }] });
  kit.finding(`${file}, set`, { guides, photos: set.json["photos"] });
  const after = await kit.previews.render({ longEdge: 1600, quality: 85, photoUuid: uuid });
  const sheet = await contactSheet([{ image: found.image, label: "LINES FOUND" }, { image: after.jpeg, label: "AFTER" }], { longEdge: 1600, quality: 85 });
  showPicture(kit, `${name}-after.jpg`, sheet.jpeg);
  return (await kit.ask(`${file}: the next picture shows it before and "AFTER". Does the building with those two lines stand upright in "AFTER"?`)) === "n" ? "not upright after" : null;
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
    for (const [i, file] of files.entries()) {
      const why = await look(kit, file, photos[i]!.uuid);
      if (why) bad.push(`${file}: ${why}`);
    }
    if (bad.length > 0) throw new Error(bad.join("; "));
  },
};
