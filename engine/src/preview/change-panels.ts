// The picture of a change map (metrics\change-map.ts, issue #400): the photo in grey with red where it changed,
// stronger red for a stronger change, beside the photo itself. Grey, so that the red also shows on a red subject.

import sharp from "sharp";
import { CHANGE_THRESHOLD, type ChangeMap } from "../metrics/index.js";
import { composite, type Composite } from "./composite.js";

const RED = [235, 20, 40] as const;
/** The red's opacity at the threshold and from the map's `strength` up. */
const OPACITY = { least: 0.35, most: 0.85 } as const;

export async function changePanels(after: Buffer, map: ChangeMap, labels: { map: string; after: string }, options: { longEdge: number; quality: number }): Promise<Composite> {
  const { width, height } = map;
  const grey = await sharp(after).rotate().greyscale().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(width * height * 3);
  const reach = Math.max(map.strength - CHANGE_THRESHOLD, 0.01);
  for (let i = 0; i < width * height; i++) {
    const d = map.distance[i] as number;
    const base = grey.data[i * grey.info.channels] as number;
    const alpha = d < CHANGE_THRESHOLD ? 0 : OPACITY.least + (OPACITY.most - OPACITY.least) * Math.min(1, (d - CHANGE_THRESHOLD) / reach);
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(base * (1 - alpha) + (RED[c] as number) * alpha);
  }
  const marked = await sharp(out, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
  return composite([{ image: marked, label: labels.map }, { image: after, label: labels.after }], options);
}
