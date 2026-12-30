// The marks of lr_suggest_corrections on a preview (issue #309 group 3): pink rings around dust, a gold horizon, cyan
// verticals, or each line to pick from with its letter; the red frame of a crop choice that cuts the subject, and the
// white box of its subject (issue #363). Shapes only, no SVG text, so no font of the machine is needed (font.ts says why).

import sharp from "sharp";
import type { Corrections, Line } from "../metrics/index.js";
import { drawText, GLYPH_HEIGHT, GLYPH_WIDTH, type Rgb } from "./font.js";

type Size = { width: number; height: number; quality: number };
/** Lines side by side to pick from differ in color: cyan, green, orange, violet. */
const COLORS: readonly Rgb[] = [{ r: 0, g: 255, b: 255 }, { r: 120, g: 255, b: 0 }, { r: 255, g: 130, b: 0 }, { r: 200, g: 110, b: 255 }];
/** The letter of the `i`-th line to pick from, on the picture and in the answer. */
export const letterOf = (i: number): string => String.fromCharCode(65 + i);
const css = ({ r, g, b }: Rgb): string => `rgb(${r},${g},${b})`;

export async function markCorrections(image: Buffer, found: Corrections, options: Size): Promise<Buffer> {
  const { width, height, quality } = options;
  const edge = Math.max(width, height);
  const line = (l: Line, colour: string): string => `<line x1="${l.x1 * width}" y1="${l.y1 * height}" x2="${l.x2 * width}" y2="${l.y2 * height}" stroke="${colour}"/>`;
  const offered = found.pick_two?.lines ?? [];
  const color = (i: number): Rgb => COLORS[i % COLORS.length]!;
  const marks = [
    ...found.dust.map((s) => `<circle cx="${s.x * width}" cy="${s.y * height}" r="${(s.radius + 0.006) * edge}" stroke="#ff0080"/>`),
    ...(found.horizon ? [line(found.horizon.line, "#ffc000")] : []),
    ...(found.verticals?.lines.map((l) => line(l, "#00ffff")) ?? []),
    ...offered.map((l, i) => line(l, css(color(i)))),
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g fill="none" stroke-width="${Math.max(2, edge / 500)}">${marks.join("")}</g></svg>`;
  const marked = sharp(image).composite([{ input: Buffer.from(svg) }]);
  if (offered.length === 0) return marked.jpeg({ quality }).toBuffer();
  const { data, info } = await marked.toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const scale = Math.max(3, Math.round(edge / 200));
  const [wide, high] = [(GLYPH_WIDTH + 2) * scale, (GLYPH_HEIGHT + 2) * scale];
  const taken: Array<[number, number]> = [];
  offered.forEach((l, i) => {
    // The letter stands beside the middle of its line, lower where another one is in the way, on black so that it reads on any wall.
    const left = Math.min(info.width - wide, Math.max(0, Math.round(((l.x1 + l.x2) / 2) * info.width) + scale));
    let top = Math.min(info.height - high, Math.round(((l.y1 + l.y2) / 2) * info.height));
    while (taken.some(([x, y]) => Math.abs(x - left) < wide && Math.abs(y - top) < high) && top + high < info.height - high) top += high;
    taken.push([left, top]);
    for (let y = top; y < top + high; y++) data.fill(0, (y * info.width + left) * 3, (y * info.width + left + wide) * 3);
    drawText(data, info.width, letterOf(i), left + scale, top + scale, scale, color(i), info.width);
  });
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).jpeg({ quality }).toBuffer();
}

/** `image` with a white box, edged in black, around `box` (0-1): what the crop choices were asked to keep. */
export async function markBox(image: Buffer, box: { x: number; y: number; w: number; h: number }, { width, height, quality }: Size): Promise<Buffer> {
  const thick = Math.max(2, Math.max(width, height) / 400);
  const rect = (colour: string, stroke: number): string => `<rect x="${box.x * width}" y="${box.y * height}" width="${box.w * width}" height="${box.h * height}" stroke="${colour}" stroke-width="${stroke}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g fill="none">${rect("#000000", 3 * thick)}${rect("#ffffff", thick)}</g></svg>`;
  return sharp(image).composite([{ input: Buffer.from(svg) }]).jpeg({ quality }).toBuffer();
}

/** `image` inside a red frame: a shape on offer that is not a good one. */
export async function markCut(image: Buffer, options: Size): Promise<Buffer> {
  const { width, height, quality } = options;
  const thick = Math.max(6, Math.round(Math.max(width, height) / 50));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${thick / 2}" y="${thick / 2}" width="${width - thick}" height="${height - thick}" fill="none" stroke="#e00000" stroke-width="${thick}"/></svg>`;
  return sharp(image).composite([{ input: Buffer.from(svg) }]).jpeg({ quality }).toBuffer();
}
