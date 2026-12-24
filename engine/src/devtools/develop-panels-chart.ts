// What `npm run develop-panels:check` (GitHub issue #309 group 2) measures by itself, so that Jim need not judge it: a
// chart with four coloured lines that lean, how far each line leans in a render, and simple figures of a render's areas.

import sharp from "sharp";

export type Line = { x1: number; y1: number; x2: number; y2: number };
export type Area = readonly [left: number, top: number, right: number, bottom: number];

export const CHART = { width: 1800, height: 1200 } as const;
/** Two lines that should be vertical and two that should be horizontal, 0-1 of the chart, each in a colour of its own. */
export const LINES = {
  red: { x1: 0.25, y1: 0.1, x2: 0.32, y2: 0.9 },
  blue: { x1: 0.75, y1: 0.1, x2: 0.68, y2: 0.9 },
  green: { x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.25 },
  yellow: { x1: 0.1, y1: 0.8, x2: 0.9, y2: 0.76 },
} as const satisfies Record<string, Line>;
export type Colour = keyof typeof LINES;
const COLOURS = Object.keys(LINES) as Colour[];
const RGB: Record<Colour, string> = { red: "#f00", blue: "#00f", green: "#0f0", yellow: "#ff0" };
const upright = (c: Colour): boolean => c === "red" || c === "blue";

export function chart(): Promise<Buffer> {
  const { width: w, height: h } = CHART;
  const lines = COLOURS.map((c) => {
    const l = LINES[c];
    return `<line x1="${l.x1 * w}" y1="${l.y1 * h}" x2="${l.x2 * w}" y2="${l.y2 * h}" stroke="${RGB[c]}" stroke-width="12"/>`;
  });
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#202020"/>${lines.join("")}</svg>`))
    .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

/** `l` as it lies in a crop of the chart, 0-1 of the crop. */
export const inCrop = (l: Line, [left, top, right, bottom]: Area): Line => {
  const x = (v: number): number => (v - left) / (right - left);
  const y = (v: number): number => (v - top) / (bottom - top);
  return { x1: x(l.x1), y1: y(l.y1), x2: x(l.x2), y2: y(l.y2) };
};

/** How strongly a pixel has the line's colour and no other line's. */
const weight = (c: Colour, r: number, g: number, b: number): number =>
  c === "red" ? r - Math.max(g, b) : c === "blue" ? b - Math.max(r, g) : c === "green" ? g - Math.max(r, b) : Math.min(r, g) - b;

/**
 * How many degrees each line of a render leans from the vertical (red, blue) or the horizontal (green, yellow): a
 * straight line fitted to the middle of its colour across the middle 40 % of the frame; null when it is not found.
 */
export async function leans(jpeg: Buffer): Promise<Record<Colour, number | null>> {
  const { data, info } = await sharp(jpeg).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const lean = (c: Colour): number | null => {
    const [along, across] = upright(c) ? [info.height, info.width] : [info.width, info.height];
    const points: Array<[number, number]> = [];
    for (let i = Math.round(along * 0.3); i < along * 0.7; i++) {
      let [sum, at] = [0, 0];
      for (let j = 0; j < across; j++) {
        const p = (upright(c) ? i * info.width + j : j * info.width + i) * 3;
        const v = weight(c, data[p] as number, data[p + 1] as number, data[p + 2] as number);
        if (v > 80) [sum, at] = [sum + v, at + v * j];
      }
      if (sum > 300) points.push([i, at / sum]);
    }
    if (points.length < along * 0.2) return null;
    const mean = (k: 0 | 1): number => points.reduce((s, p) => s + p[k], 0) / points.length;
    const [mx, my] = [mean(0), mean(1)];
    const slope = points.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / points.reduce((s, [x]) => s + (x - mx) ** 2, 0);
    return Math.round((Math.atan(slope) * 180 * 100) / Math.PI) / 100;
  };
  return Object.fromEntries(COLOURS.map((c) => [c, lean(c)])) as Record<Colour, number | null>;
}

async function grey(jpeg: Buffer, [l, t, r, b]: Area): Promise<{ data: Buffer; width: number }> {
  const { width, height } = await sharp(jpeg).metadata();
  const [left, top] = [Math.round(l * width), Math.round(t * height)];
  const { data, info } = await sharp(jpeg)
    .extract({ left, top, width: Math.round(r * width) - left, height: Math.round(b * height) - top })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width };
}

/** An area's mean brightness, 0-255. */
export async function brightness(jpeg: Buffer, area: Area): Promise<number> {
  const { data } = await grey(jpeg, area);
  return data.reduce((s, v) => s + v, 0) / data.length;
}

/** An area's fine detail: the mean difference between neighbouring pixels. */
export async function detail(jpeg: Buffer, area: Area): Promise<number> {
  const { data, width } = await grey(jpeg, area);
  let [sum, n] = [0, 0];
  for (let i = 1; i < data.length; i++) if (i % width !== 0) [sum, n] = [sum + Math.abs((data[i] as number) - (data[i - 1] as number)), n + 1];
  return sum / n;
}

/** The mean difference of two renders, all channels, 0-255; 255 when their sizes differ. */
export async function difference(a: Buffer, b: Buffer): Promise<number> {
  const [x, y] = await Promise.all([sharp(a).removeAlpha().raw().toBuffer(), sharp(b).removeAlpha().raw().toBuffer()]);
  if (x.length !== y.length) return 255;
  return x.reduce((s, v, i) => s + Math.abs(v - (y[i] as number)), 0) / x.length;
}
