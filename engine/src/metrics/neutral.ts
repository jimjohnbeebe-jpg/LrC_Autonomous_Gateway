// The colour of the light in a rendered photo, told apart from the colour of its subjects (GitHub issue #401). The mean of
// a whole picture follows a red dress or a green lawn. Here only the least colourful part of the midtones counts: walls,
// roads, clouds, clothes that are white or grey. A share of the pixels, not a chroma limit, so that a room under warm
// lamps still has its "greys", and they come out warm.

import sharp from "sharp";
import { rgbToLab } from "./perceptual.js";
import { round, type Lab } from "./types.js";

/** The picture is averaged down to this first: noise and small coloured things fade [inference: the figure]. */
const EDGE = 64;
const MIDTONES = [20, 85] as const;
/** The least colourful third of the midtones [inference: the figure]. */
const SHARE = 1 / 3;
/** Fewer midtone pixels than this share of the picture tell nothing [inference: the figure]. */
const MIN_MIDTONES = 0.05;

/** L*: the mean of the whole picture. a*, b*: of its most neutral midtones, or null when it has hardly any midtones. */
export type Light = { L: number; tint: { a: number; b: number } | null };

/** `raw`: the size of the picture when `image` holds bare pixels, not a file. */
export async function lightColor(image: Buffer, raw?: { width: number; height: number; channels: 1 | 2 | 3 | 4 }): Promise<Light> {
  const { data, info } = await sharp(image, raw ? { raw } : {}).rotate().resize(EDGE, EDGE, { fit: "inside" }).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const all: Lab[] = [];
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = info.channels >= 3 ? [data[i], data[i + 1], data[i + 2]] : [data[i], data[i], data[i]];
    all.push(rgbToLab(r as number, g as number, b as number));
  }
  const mid = all.filter((p) => p.L >= MIDTONES[0] && p.L <= MIDTONES[1]).sort((x, y) => Math.hypot(x.a, x.b) - Math.hypot(y.a, y.b));
  const mean = (list: readonly Lab[], key: "L" | "a" | "b"): number => round(list.reduce((sum, p) => sum + p[key], 0) / list.length, 2);
  const neutral = mid.slice(0, Math.ceil(mid.length * SHARE));
  return { L: mean(all, "L"), tint: mid.length < all.length * MIN_MIDTONES ? null : { a: mean(neutral, "a"), b: mean(neutral, "b") } };
}
