// The marks of lr_suggest_corrections on a preview (issue #309 group 3): pink rings around dust, a gold horizon, cyan
// verticals; and the red frame of a crop choice that cuts the subject (issue #363). Shapes only, no SVG text, so no font of the machine is needed (font.ts says why).

import sharp from "sharp";
import type { Corrections, Line } from "../metrics/index.js";

export async function markCorrections(image: Buffer, found: Corrections, options: { width: number; height: number; quality: number }): Promise<Buffer> {
  const { width, height, quality } = options;
  const edge = Math.max(width, height);
  const line = (l: Line, colour: string): string => `<line x1="${l.x1 * width}" y1="${l.y1 * height}" x2="${l.x2 * width}" y2="${l.y2 * height}" stroke="${colour}"/>`;
  const marks = [
    ...found.dust.map((s) => `<circle cx="${s.x * width}" cy="${s.y * height}" r="${(s.radius + 0.006) * edge}" stroke="#ff0080"/>`),
    ...(found.horizon ? [line(found.horizon.line, "#ffc000")] : []),
    ...(found.verticals?.lines.map((l) => line(l, "#00ffff")) ?? []),
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g fill="none" stroke-width="${Math.max(2, edge / 500)}">${marks.join("")}</g></svg>`;
  return sharp(image).composite([{ input: Buffer.from(svg) }]).jpeg({ quality }).toBuffer();
}

/** `image` inside a red frame: a shape on offer that is not a good one. */
export async function markCut(image: Buffer, options: { width: number; height: number; quality: number }): Promise<Buffer> {
  const { width, height, quality } = options;
  const thick = Math.max(6, Math.round(Math.max(width, height) / 50));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${thick / 2}" y="${thick / 2}" width="${width - thick}" height="${height - thick}" fill="none" stroke="#e00000" stroke-width="${thick}"/></svg>`;
  return sharp(image).composite([{ input: Buffer.from(svg) }]).jpeg({ quality }).toBuffer();
}
