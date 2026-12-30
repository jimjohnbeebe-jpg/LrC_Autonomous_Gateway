// Question 11 of the parity test plan (issue #364): the guides lr_set_upright_guides suggests itself, on every building in the
// folder. All fitting photos are tried and named: on 2026-12-30 only the first file by name was. Whether a building stands
// upright afterwards is measured; Jim is asked once, on the first one, as he wants no repeated questions [stated: Jim, 2026-12-30].

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { setUprightGuides } from "../../../mcp/tools-upright.js";
import { findCorrections } from "../../../metrics/index.js";
import type { UprightGuide } from "../../../params/index.js";
import { contactSheet } from "../../../preview/index.js";
import { Skip, type Kit, type ParityCheck } from "../check.js";
import { showPicture } from "../show.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";
/** Sideways per down that still counts as upright: 1.1 degrees [inference]; a wall that leaned by .163 was at .011 after [handle: docs\reports\phase11\CROP-UPRIGHT-363.md "The second session"]. */
const UPRIGHT = 0.02;
/** Fewer lines than this say nothing about the whole building. */
const FEW = 3;
type Row = { status: string; reason?: string; guides?: UprightGuide[] };
type Look = { why: string | null; sheet?: Buffer };

/**
 * Whether a line is the edge of the white border Upright leaves at the picture's sides: nothing but white between it and the
 * nearer side. Only for a photo Upright is on: a wall in front of a blown-out sky looks the same. The finder itself has no
 * such rule and needs none, since no lines are offered from a photo Transform has warped (tools-corrections.ts `warped`).
 */
async function borders(jpeg: Buffer): Promise<(l: UprightGuide) => boolean> {
  const { data, info } = await sharp(jpeg).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  return (l) => {
    const left = l.x1 + l.x2 < 1;
    let [white, all] = [0, 0];
    for (let y = Math.ceil(l.y1 * height); y < l.y2 * height; y++) {
      const x = (l.x1 + ((l.x2 - l.x1) * (y / height - l.y1)) / (l.y2 - l.y1)) * width;
      // Six pixels off, where the edge no longer blurs it.
      const [from, to] = left ? [0, Math.floor(x) - 6] : [Math.ceil(x) + 6, width];
      for (let i = from; i < to; i++) {
        all++;
        if (data[(y * width + i) * channels]! >= 250) white++;
      }
    }
    return all > 0 && white >= 0.98 * all;
  };
}

/**
 * How far from upright the building is in the render after; null when too few lines are found. Guides are only set where one
 * lean fits the whole picture, so all lines between the borders count: the median of their slopes, each without its sign,
 * as the two sides lean opposite ways. The lines set need not be among those found again [handle:
 * docs\reports\phase11\CROP-UPRIGHT-363.md "The second session"].
 */
export async function leanAfter(jpeg: Buffer, { width, height }: { width: number; height: number }): Promise<number | null> {
  const { verticals, pick_two, no_verticals } = await findCorrections(jpeg);
  if (no_verticals?.why === "straight") return 0;
  const border = await borders(jpeg);
  const slopes = (verticals?.lines ?? pick_two?.lines ?? [])
    .filter((l) => !border(l))
    .map((l) => Math.abs(((l.x2 - l.x1) * width) / ((l.y2 - l.y1) * height)))
    .sort((p, q) => p - q);
  // Two sure lines are already fitted to the whole picture.
  if (slopes.length < (verticals ? 2 : FEW)) return null;
  const half = slopes.length / 2;
  return (slopes[Math.ceil(half) - 1]! + slopes[Math.floor(half)]!) / 2;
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
  const lean = await leanAfter(after.jpeg, after);
  kit.finding(`${file}, after`, { lean: lean ?? "not measured", photos: set.json["photos"] });
  const sheet = await contactSheet([{ image: found.image, label: "LINES FOUND" }, { image: after.jpeg, label: "AFTER" }], { longEdge: 1600, quality: 85 });
  return { why: (set.json["photos"] as Row[])[0]?.status !== "set" ? "the guides were not set" : lean === null ? "not measured whether it stands upright: too few lines were found in the picture after" : lean > UPRIGHT ? `it still leans, by ${lean.toFixed(3)}` : null, sheet: sheet.jpeg };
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
