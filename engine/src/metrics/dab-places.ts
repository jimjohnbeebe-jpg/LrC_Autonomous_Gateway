// Where test dabs of a mask show in a render (session\lens-check.ts): the same photo rendered without and with them, each
// dab moving the exposure strongly. Compared as a ratio of light, so the picture under a dab does not pull its middle.

import sharp from "sharp";
import { LINEAR } from "./perceptual.js";

type Point = { x: number; y: number };
/** How strongly a place changed, 0 (not) to 1 (by FULL_STOPS or more). */
type Change = { data: Float32Array; width: number; height: number };

/** A change of this many stops counts fully, and one under FLOOR of it not at all [inference: the figures]. */
const FULL_STOPS = 2;
const FLOOR = 0.2;
/** Kept off zero: a black place says nothing. */
const BLACK = 0.0015;

async function light(jpeg: Buffer): Promise<{ data: Uint8Array; width: number; height: number }> {
  const { data, info } = await sharp(jpeg).rotate().greyscale().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  return { data: info.channels === 1 ? data : Uint8Array.from({ length: info.width * info.height }, (_, i) => data[i * info.channels] as number), width: info.width, height: info.height };
}

/** The mean grey value (0-255) around each point, `reach` in 0-1 of the picture's long side. */
export async function greyAt(jpeg: Buffer, points: readonly Point[], reach: number): Promise<number[]> {
  const m = await light(jpeg);
  return points.map((p) => {
    let [sum, n] = [0, 0];
    each(m, p, reach, (i) => ([sum, n] = [sum + (m.data[i] as number), n + 1]));
    return n === 0 ? 0 : sum / n;
  });
}

function each(m: { width: number; height: number }, p: Point, reach: number, visit: (i: number, x: number, y: number) => void): void {
  const far = reach * Math.max(m.width, m.height);
  const [x0, x1] = [Math.max(0, Math.round(p.x * m.width - far)), Math.min(m.width, Math.round(p.x * m.width + far))];
  const [y0, y1] = [Math.max(0, Math.round(p.y * m.height - far)), Math.min(m.height, Math.round(p.y * m.height + far))];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) visit(y * m.width + x, x, y);
}

/** The middle of the change within `window` (0-1 of the long side) of each point, in 0-1 of the picture; null where there is too little of it, or it reaches the picture's edge. */
export async function dabPlaces(before: Buffer, after: Buffer, points: readonly Point[], window: number): Promise<Array<Point | null>> {
  const [a, b] = [await light(before), await light(after)];
  if (a.width !== b.width || a.height !== b.height) return points.map(() => null);
  const m: Change = { width: a.width, height: a.height, data: new Float32Array(a.data.length) };
  for (let i = 0; i < a.data.length; i++) {
    const stops = Math.abs(Math.log2(((LINEAR[b.data[i] as number] as number) + BLACK) / ((LINEAR[a.data[i] as number] as number) + BLACK)));
    m.data[i] = Math.min(1, stops / FULL_STOPS);
  }
  return points.map((p) => {
    let [sum, sx, sy, edge] = [0, 0, 0, false];
    each(m, p, window, (i, x, y) => {
      const v = m.data[i] as number;
      if (v < FLOOR) return;
      if (x === 0 || y === 0 || x === m.width - 1 || y === m.height - 1) edge = true;
      [sum, sx, sy] = [sum + v, sx + v * (x + 0.5), sy + v * (y + 0.5)];
    });
    // Under 12 pixels' worth, a few changed pixels of JPEG noise could be taken for a dab [inference: the figure].
    return sum < 12 || edge ? null : { x: sx / sum / m.width, y: sy / sum / m.height };
  });
}
