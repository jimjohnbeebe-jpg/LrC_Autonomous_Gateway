// The pictures of lr_inspect_mask (issue #400): the mask in black and white beside the photo with the mask in red, as
// Lightroom's own overlay shows it, and the places where its edge misses the photo's boxed: yellow for an untreated
// rim, cyan for a spill.

import sharp from "sharp";
import type { MaskMatte, RegionBox } from "../metrics/index.js";
import { composite, type Composite } from "./composite.js";

const RED = [235, 20, 40] as const;
const OPACITY = 0.55;

export async function mattePanels(photo: Buffer, matte: MaskMatte, marks: { halo: RegionBox[]; spill: RegionBox[] }, options: { longEdge: number; quality: number }): Promise<Composite> {
  const { width, height, alpha } = matte;
  const base = await sharp(photo).rotate().removeAlpha().toColourspace("srgb").raw().toBuffer();
  const grey = new Uint8Array(width * height);
  const red = new Uint8Array(width * height * 3);
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i] as number;
    grey[i] = Math.round(a * 255);
    for (let c = 0; c < 3; c++) red[i * 3 + c] = Math.round((base[i * 3 + c] as number) * (1 - a * OPACITY) + (RED[c] as number) * a * OPACITY);
  }
  const png = (data: Uint8Array, channels: 1 | 3) => sharp(data, { raw: { width, height, channels } });
  const pad = 4;
  const box = (colour: string) => (b: RegionBox): string =>
    `<rect x="${b.x * width - pad}" y="${b.y * height - pad}" width="${b.w * width + 2 * pad}" height="${b.h * height + 2 * pad}" stroke="${colour}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g fill="none" stroke-width="${Math.max(2, Math.max(width, height) / 400)}">${marks.halo.map(box("#ffd000")).join("")}${marks.spill.map(box("#00e5ff")).join("")}</g></svg>`;
  const [shape, overlay] = await Promise.all([
    png(grey, 1).toColourspace("srgb").png({ compressionLevel: 1 }).toBuffer(),
    png(red, 3).composite([{ input: Buffer.from(svg) }]).png({ compressionLevel: 1 }).toBuffer(),
  ]);
  return composite([{ image: shape, label: "1 MASK, WHITE IS FULL EFFECT" }, { image: overlay, label: "2 MASK IN RED ON THE PHOTO" }], options);
}
