// What lr_suggest_corrections looks for in a preview (issue #309 group 3): dark dust spots on smooth areas, a tilted
// horizon and two leaning verticals. The method and its thresholds are upstream's [upstream claim: Automaat/lightroom-mcp@c1cda03
// server/src/correction-features.ts dustSpots, alignment], rewritten on our luma grid (sharpness.ts resampleLuma) at the
// same 768 px long edge, its only tuning. Pure functions of the luma; findCorrections decodes with sharp. Every point is
// in 0-1 of the image, from its top-left. A confidence is a heuristic, not a probability: a bird, or every cell of a
// checked pattern, can look like dust, and a shoreline like a horizon.

import sharp from "sharp";
import { resampleLuma } from "./sharpness.js";

export const CORRECTION_LONG_EDGE = 768;

export type Frame = { width: number; height: number; data: Float64Array };
export type Line = { x1: number; y1: number; x2: number; y2: number };
/** `radius` in shares of the long edge. */
export type DustSpot = { x: number; y: number; radius: number; confidence: number };
/** `degrees`: how far the line falls to the right; positive when its right end is the lower one. */
export type Horizon = { line: Line; degrees: number; confidence: number };
export type Corrections = { dust: DustSpot[]; horizon: Horizon | null; verticals: { lines: [Line, Line]; confidence: number } | null };

const MAX_SPOTS = 12;
const MAX_LINES = 6;
const share = (n: number): number => Math.round(100 * Math.min(1, n)) / 100;

/** (width + 1) x (height + 1) running sums, so that a tile's mean costs the same at every size. */
function summedArea({ width, height, data }: Frame): { sum: Float64Array; stride: number } {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[y * width + x]!;
      sum[(y + 1) * stride + x + 1] = row + sum[y * stride + x + 1]!;
    }
  }
  return { sum, stride };
}

/** At each size, a tile darker by 10 levels or more than all eight tiles around it, which are within 10 levels of each other. */
export function dustSpots(frame: Frame): DustSpot[] {
  const { width, height } = frame;
  const { sum, stride } = summedArea(frame);
  let spots: { x: number; y: number; r: number; confidence: number }[] = [];
  for (const r of [2, 4, 7, 11]) {
    const d = 2 * r;
    const mean = (i: number): number => (sum[i]! + sum[i + d * stride + d]! - sum[i + d]! - sum[i + d * stride]!) / (d * d);
    const around = [-stride - 1, -stride, -stride + 1, -1, 1, stride - 1, stride, stride + 1];
    const step = Math.max(1, Math.floor(r / 2));
    for (let y = 3 * r; y <= height - 3 * r; y += step) {
      for (let x = 3 * r; x <= width - 3 * r; x += step) {
        const i = (y - r) * stride + x - r;
        const centre = mean(i);
        let [low, high] = [255, 0];
        const smooth = around.every((offset) => {
          const v = mean(i + offset * d);
          low = Math.min(low, v);
          high = Math.max(high, v);
          return low - centre >= 10 && high - low <= 10;
        });
        if (!smooth) continue;
        const contrast = low - centre;
        const confidence = share(contrast / (contrast + 20 + 1.5 * (high - low)));
        if (confidence < 0.5) continue;
        const same = (s: { x: number; y: number; r: number }): boolean => Math.hypot(s.x - x, s.y - y) <= 2 * Math.max(r, s.r);
        if (spots.some((s) => same(s) && s.confidence >= confidence)) continue;
        spots = [...spots.filter((s) => !same(s)), { x, y, r, confidence }].sort((a, b) => b.confidence - a.confidence).slice(0, MAX_SPOTS);
      }
    }
  }
  return spots.map((s) => ({ x: s.x / width, y: s.y / height, radius: s.r / Math.max(width, height), confidence: s.confidence }));
}

type Edge = { along: number; across: number; strength: number };
/** A scan runs across the lines looked for: down the image for a horizon, sideways for verticals. */
type Axis = { length: number; span: number; vertical: boolean };
type Fit = { line: Line; confidence: number; slope: number };

/** The six strongest luma steps of each of up to 128 scans. */
function scanEdges({ width, data }: Frame, { length, span, vertical }: Axis): Edge[][] {
  const stride = vertical ? 1 : width;
  const scans: Edge[][] = [];
  for (let along = 0; along < length; along += Math.ceil(length / 128)) {
    const edges: Edge[] = [];
    for (let across = 2; across < span - 2; across++) {
      const i = vertical ? along * width + across : across * width + along;
      const strength = Math.abs(data[i + stride]! + data[i + 2 * stride]! - data[i - stride]! - data[i - 2 * stride]!);
      if (strength < 50) continue;
      const last = edges.at(-1);
      if (last && last.across + 3 >= across) {
        if (last.strength >= strength) continue;
        edges.pop();
      }
      edges.push({ along, across, strength });
    }
    scans.push(edges.sort((a, b) => b.strength - a.strength).slice(0, 6));
  }
  return scans;
}

/** Each slope up to 1 in 5 and each middle height that 55 % of the scans have an edge on, the best first. */
function votedLines(scans: readonly Edge[][], { length, span }: Axis): { slope: number; centre: number; votes: number }[] {
  const peaks: { slope: number; centre: number; votes: number }[] = [];
  const votes = new Uint16Array(span);
  for (let rise = -Math.floor(length / 5); rise <= length / 5; rise += 2) {
    votes.fill(0);
    const slope = rise / length;
    for (const e of scans.flat()) {
      const middle = Math.round(e.across - slope * (e.along - length / 2));
      for (let j = Math.max(0, middle - 1); j <= Math.min(span - 1, middle + 1); j++) votes[j]!++;
    }
    votes.forEach((n, centre) => n >= scans.length * 0.55 && peaks.push({ slope, centre, votes: n }));
  }
  return peaks.sort((a, b) => b.votes - a.votes);
}

/** The least-squares line through the scans' edges near a voted one; null with fewer than 65 % of the scans on it. */
function fitLine(scans: readonly Edge[][], { length, span, vertical }: Axis, peak: { slope: number; centre: number }): Fit | null {
  const on = scans.flatMap((edges) => edges.find((e) => Math.abs(e.across - peak.centre - peak.slope * (e.along - length / 2)) <= 2) ?? []);
  if (on.length < 2 || on.length < scans.length * 0.65) return null;
  const mean = (key: "along" | "across"): number => on.reduce((n, e) => n + e[key], 0) / on.length;
  const [x, y] = [mean("along"), mean("across")];
  const slope = on.reduce((n, e) => n + (e.along - x) * (e.across - y), 0) / on.reduce((n, e) => n + (e.along - x) ** 2, 0);
  const at = (along: number): [number, number] => [(along + 0.5) / length, Math.max(0, Math.min(1, (y + slope * (along - x) + 0.5) / span))];
  const [[a1, c1], [a2, c2]] = [at(on[0]!.along), at(on.at(-1)!.along)];
  return { line: vertical ? { x1: c1, y1: a1, x2: c2, y2: a2 } : { x1: a1, y1: c1, x2: a2, y2: c2 }, slope, confidence: share(on.length / scans.length) };
}

function findLines(frame: Frame, vertical: boolean): Fit[] {
  const axis: Axis = vertical ? { length: frame.height, span: frame.width, vertical } : { length: frame.width, span: frame.height, vertical };
  const scans = scanEdges(frame, axis);
  const [from, to] = vertical ? (["x1", "x2"] as const) : (["y1", "y2"] as const);
  const found: Fit[] = [];
  for (const peak of votedLines(scans, axis)) {
    const fit = fitLine(scans, axis, peak);
    if (!fit || found.some((f) => Math.abs(f.line[from] - fit.line[from]) < 0.045 && Math.abs(f.line[to] - fit.line[to]) < 0.045)) continue;
    if (found.push(fit) === MAX_LINES) break;
  }
  return found;
}

/** The strongest near-level line, when it is tilted by 0.25 degrees or more and no other about as strong has another slope. */
export function findHorizon(frame: Frame): Horizon | null {
  const [first, ...others] = findLines(frame, false);
  if (!first || others.some((l) => l.confidence >= first.confidence - 0.1 && Math.abs(first.slope - l.slope) > 0.015)) return null;
  const degrees = Math.round(((Math.atan(first.slope) * 180) / Math.PI) * 100) / 100;
  return Math.abs(degrees) >= 0.25 ? { line: first.line, degrees, confidence: first.confidence } : null;
}

/** The first two near-vertical lines at least 0.18 of the width apart, unless both are plumb. */
export function findVerticals(frame: Frame): Corrections["verticals"] {
  const all = findLines(frame, true);
  for (const a of all) {
    for (const b of all) {
      if (b.line.x1 - a.line.x1 < 0.18 || b.line.x2 - a.line.x2 < 0.18) continue;
      if (Math.max(Math.abs(a.slope), Math.abs(b.slope)) < 0.005) continue;
      return { lines: [a.line, b.line], confidence: Math.min(a.confidence, b.confidence) };
    }
  }
  return null;
}

export async function findCorrections(image: Buffer): Promise<Corrections> {
  const { data, info } = await sharp(image).rotate().removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const frame = resampleLuma(data, info.width, info.height, info.channels, Math.min(CORRECTION_LONG_EDGE, Math.max(info.width, info.height)));
  return { dust: dustSpots(frame), horizon: findHorizon(frame), verticals: findVerticals(frame) };
}
