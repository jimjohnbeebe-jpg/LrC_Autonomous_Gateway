// An export_preview of a scene drawn in the STORED photo and seen through the photo's own crop (params\crop-frame.ts).

import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { cropFrame, cropView, toPhoto, withMirrorMapping } from "../../src/params/index.js";
import { lr, plugin, tmp } from "./session-harness.js";

export const SIZE = { width: 6000, height: 4000 };

/** `stored`: the grey of the stored photo at (x, y), in its pixels / 1000. */
export function installScene(stored: (x: number, y: number) => number): void {
  let shots = 0;
  lr.photoSize = { ...SIZE };
  plugin.handlers.set("export_preview", async (p) => {
    const frame = withMirrorMapping(cropFrame(lr.settingsOf(String(p["photo_uuid"] ?? p["target_uuid"] ?? lr.uuid)), SIZE));
    const quarter = ["BC", "DA", "CB", "AD"].includes(frame.turn);
    const { aspect } = cropView({ ...frame, turn: quarter ? "BC" : "AB" }, SIZE);
    const long = Number(p["long_edge"]);
    const [width, height] = aspect >= 1 ? [long, Math.round(long / aspect)] : [Math.round(long * aspect), long];
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = toPhoto(frame, { x: (x + 0.5) / width, y: (y + 0.5) / height });
        data[y * width + x] = stored(at.x * 6, at.y * 4);
      }
    }
    const dir = path.join(tmp, "previews", `shot-${++shots}`);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "shot.jpg");
    await sharp(data, { raw: { width, height, channels: 1 } }).toColourspace("srgb").jpeg({ quality: 92 }).toFile(file);
    return { ok: true, payload: { uuid: String(p["photo_uuid"]), path: file, export_ms: 5 } };
  });
}
