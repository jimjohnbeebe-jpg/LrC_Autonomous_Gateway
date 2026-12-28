// How much of a picture changed outside one box (issue #427): a Point Color shift reaches every place with that color.

import sharp from "sharp";
import { boxToRect, type RegionBox } from "./regions.js";

const LONG_EDGE = 200;
/** Levels (0-255) a channel must move to count: above what JPEG and the small size change by themselves [inference]. */
const LEVELS = 8;

/** The % of the pixels outside `box` that changed between two renders of one photo, at a small size. */
export async function changedElsewhere(before: Buffer, after: Buffer, box: RegionBox): Promise<number> {
  const small = (jpeg: Buffer) => sharp(jpeg).rotate().resize(LONG_EDGE, LONG_EDGE, { fit: "inside" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([small(before), small(after)]);
  const { width, height, channels } = a.info;
  const rect = boxToRect(box, width, height);
  let [seen, changed] = [0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height) continue;
      const i = (y * width + x) * channels;
      seen++;
      if ([0, 1, 2].some((c) => Math.abs((a.data[i + c] as number) - (b.data[i + c] as number)) >= LEVELS)) changed++;
    }
  }
  return seen === 0 ? 0 : Math.round((changed / seen) * 1000) / 10;
}
