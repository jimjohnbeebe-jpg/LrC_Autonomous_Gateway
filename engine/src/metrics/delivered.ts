// A finished file on disk, measured (GitHub issue #401, the check of exported files): a JPEG, TIFF, PNG or anything else sharp
// opens. It is read small, in sRGB whatever its colour profile, so a 45-megapixel JPEG costs a fraction of a full decode.

import sharp from "sharp";
import { computeMetrics } from "./compute.js";
import { levels, whiteOf, xyzOf } from "./light-shift.js";
import { rgbToLab } from "./perceptual.js";
import type { Lab } from "./types.js";

/** Large enough that a blown window still shows as clipped, small enough for thousands of files [inference: the figure]. */
const EDGE = 1024;
/** A mean saturation under this, in %, with no coloured pixel: a black and white picture [inference: the figure]. */
const GRAY_SATURATION = 1;
/** Light and colour are read from the picture averaged down to this: noise and small coloured things fade [inference: the figure]. */
const SMALL = 64;
/** Colour is read where it can be: not in the blacks and the near whites. Fewer such pixels than this share tell nothing [inference: the figures]. */
const MIDTONES = [20, 85] as const;
const MIN_MIDTONES = 0.05;
const TONES = Array.from({ length: 20 }, (_, i) => (i + 0.5) / 20);
const COLOURS = [0.2, 0.35, 0.5, 0.65, 0.8] as const;

/**
 * `L`: mean L* of the picture; `tones`: 20 evenly spread levels of its L*; `white`: levels of how warm and how green its midtones
 * are (light-shift.ts), null for a black and white one or one with hardly any midtones; `blown`, `crushed`: % of the pixels (clip_high_tone_pct,
 * clip_low_pct of compute.ts).
 */
export type White = { warm: number[]; green: number[] };
export type Delivered = { L: number; tones: number[]; white: White | null; blown: number; crushed: number };

async function smallLabs(raw: Buffer, info: { width: number; height: number; channels: 1 | 2 | 3 | 4 }): Promise<Lab[]> {
  const small = await sharp(raw, { raw: { width: info.width, height: info.height, channels: info.channels } }).resize(SMALL, SMALL, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const { channels } = small.info;
  return Array.from({ length: small.data.length / channels }, (_, i) => {
    const at = (c: number): number => small.data[i * channels + (channels >= 3 ? c : 0)] as number;
    return rgbToLab(at(0), at(1), at(2));
  });
}

export async function measureDelivered(file: string): Promise<Delivered> {
  const { data, info } = await sharp(file, { limitInputPixels: false })
    .rotate()
    .resize(EDGE, EDGE, { fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const m = computeMetrics(data, info.width, info.height, info.channels);
  const labs = await smallLabs(data, info);
  const mid = labs.filter((p) => p.L >= MIDTONES[0] && p.L <= MIDTONES[1]).map((p) => whiteOf(xyzOf(p)));
  const gray = m.chromatic_pct === 0 && m.saturation_mean < GRAY_SATURATION;
  const white = gray || mid.length < labs.length * MIN_MIDTONES ? null : { warm: levels(mid.map((w) => w.warm), COLOURS), green: levels(mid.map((w) => w.green), COLOURS) };
  const lights = labs.map((p) => p.L);
  return { L: lights.reduce((sum, L) => sum + L, 0) / lights.length, tones: levels(lights, TONES), white, blown: m.clip_high_tone_pct, crushed: m.clip_low_pct };
}

/** A small sRGB JPEG of the file, for a sheet. */
export const deliveredThumb = (file: string, edge: number, quality: number): Promise<Buffer> =>
  sharp(file, { limitInputPixels: false }).rotate().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).toColourspace("srgb").flatten({ background: "#fff" }).jpeg({ quality }).toBuffer();
