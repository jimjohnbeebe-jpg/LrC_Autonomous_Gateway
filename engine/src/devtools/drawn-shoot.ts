// A shoot drawn for the scenes check (GitHub issue #401): small JPEGs with capture times and exposure settings in their EXIF,
// in five parts whose light is known, all on one day long ago, so that the check's photos can be named by their date.

import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

export const DAY = "2001-02-03";
/** What each part is to become; the first starts the shoot. */
export const PARTS = [
  { name: "daylight", starts: "start" },
  { name: "the same exposure under warm lamps", starts: "color" },
  { name: "a dark room", starts: "light" },
  { name: "a sunset, after a pause", starts: "pause", drifts: true },
  { name: "daylight, two hours later", starts: "pause" },
] as const;

type Shot = { seconds: number; shutter: string; iso: number; paper: string };
/** What photo `i` of a part of `each` is shot with; `part` counts from 0. */
export function shotAt(part: number, i: number, each: number): Shot {
  const at = 9 * 3600 + part * each * 5 + i * 5;
  if (part === 0) return { seconds: at, shutter: "1/1000", iso: 100, paper: "#8a8a88" };
  if (part === 1) return { seconds: at, shutter: "1/1000", iso: 100, paper: "#a88352" };
  if (part === 2) return { seconds: at, shutter: "1/60", iso: 3200, paper: "#8a8a88" };
  // Four stops over the whole part.
  if (part === 3) return { seconds: at + 900, shutter: `1/${Math.round(500 / 2 ** ((4 * i) / each))}`, iso: 100, paper: "#8a8a88" };
  return { seconds: at + 900 + 7200, shutter: "1/1000", iso: 100, paper: "#8a8a88" };
}

const two = (n: number): string => String(n).padStart(2, "0");
/** `each` photos per part, written to `dir`; the paths in capture order. */
export async function drawShoot(dir: string, each: number): Promise<string[]> {
  mkdirSync(dir, { recursive: true });
  const files: string[] = [];
  for (let part = 0; part < PARTS.length; part++) {
    for (let i = 0; i < each; i++) {
      const s = shotAt(part, i, each);
      const time = `${DAY.replaceAll("-", ":")} ${two(Math.floor(s.seconds / 3600))}:${two(Math.floor(s.seconds / 60) % 60)}:${two(s.seconds % 60)}`;
      // A dark and a light band, and a mark that moves, so that no two pictures are the same.
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="${s.paper}"/><rect width="600" height="90" fill="#fff" opacity="0.4"/><rect y="320" width="600" height="80" fill="#000" opacity="0.5"/><circle cx="${40 + (i * 37) % 520}" cy="200" r="30" fill="#c02030"/></svg>`;
      const file = path.join(dir, `shoot-${part + 1}-${String(i + 1).padStart(3, "0")}.jpg`);
      await sharp(Buffer.from(svg))
        .jpeg({ quality: 85 })
        .withExif({ IFD0: { Make: "AVG", Model: "Drawn" }, IFD2: { DateTimeOriginal: time, ExposureTime: s.shutter, FNumber: "4/1", ISOSpeedRatings: String(s.iso), ExposureBiasValue: "0/1" } })
        .toFile(file);
      files.push(file);
    }
  }
  return files;
}
