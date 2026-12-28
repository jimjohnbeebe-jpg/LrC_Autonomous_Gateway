// A finished file on disk, measured (GitHub issue #401, the check of exported files): a JPEG, TIFF, PNG or anything else sharp
// opens. It is read small, in sRGB whatever its colour profile, so a 45-megapixel JPEG costs a fraction of a full decode.

import sharp from "sharp";
import { computeMetrics } from "./compute.js";
import { lightColor } from "./neutral.js";

/** Large enough that a blown window still shows as clipped, small enough for thousands of files [inference: the figure]. */
const EDGE = 1024;
/** A mean saturation under this, in %, with no coloured pixel: a black and white picture [inference: the figure]. */
const GRAY_SATURATION = 1;

/**
 * `L`: mean L* of the picture; p5 to p95: L* percentiles; `tint`: the colour of its most neutral midtones (neutral.ts), null
 * for a black and white one or one with hardly any midtones; `blown`, `crushed`: % of the pixels (clip_high_tone_pct,
 * clip_low_pct of compute.ts).
 */
export type Delivered = { L: number; p5: number; p50: number; p95: number; tint: { a: number; b: number } | null; blown: number; crushed: number };

export async function measureDelivered(file: string): Promise<Delivered> {
  const { data, info } = await sharp(file, { limitInputPixels: false })
    .rotate()
    .resize(EDGE, EDGE, { fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const m = computeMetrics(data, info.width, info.height, info.channels);
  const light = await lightColor(data, { width: info.width, height: info.height, channels: info.channels });
  const gray = m.chromatic_pct === 0 && m.saturation_mean < GRAY_SATURATION;
  const { p5, p50, p95 } = m.perceptual.L;
  return { L: light.L, p5, p50, p95, tint: gray ? null : light.tint, blown: m.clip_high_tone_pct, crushed: m.clip_low_pct };
}

/** A small sRGB JPEG of the file, for a sheet. */
export const deliveredThumb = (file: string, edge: number, quality: number): Promise<Buffer> =>
  sharp(file, { limitInputPixels: false }).rotate().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).toColourspace("srgb").flatten({ background: "#fff" }).jpeg({ quality }).toBuffer();
