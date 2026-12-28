// Making one rendering of a photo look like another with a few sliders (GitHub issue #360: the SDR version of an HDR edit
// against the edit before HDR). Both renders are averaged into a coarse grid of L*a*b* cells, so noise, detail and the JPEG do
// not count. What a slider does to the cells is measured by moving it once; a damped least squares step inside the sliders'
// limits then gives the next values, and each render corrects the estimate (Broyden's method), as color-match does for a color.

import sharp from "sharp";
import { deltaE00 } from "./delta-e.js";
import { rgbToLab } from "./perceptual.js";
import type { Lab } from "./types.js";

const COLUMNS = 32;
const ROWS = 24;
/** How far a slider is moved to see what it does [inference: enough to show over the noise of a JPEG]. */
const PROBE = 25;
/** Keeps a step small where the sliders do nearly the same thing or nothing [inference]. */
const DAMPING = 0.01;

/** The picture as a grid of mean colors. */
export async function labGrid(image: Buffer): Promise<Lab[]> {
  const { data, info } = await sharp(image).rotate().removeAlpha().toColourspace("srgb").resize(COLUMNS, ROWS, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  return Array.from({ length: COLUMNS * ROWS }, (_, i) => rgbToLab(data[i * info.channels]!, data[i * info.channels + 1]!, data[i * info.channels + 2]!));
}

/** The mean CIEDE2000 difference of the cells. */
export const gridDifference = (a: readonly Lab[], b: readonly Lab[]): number => a.reduce((sum, cell, i) => sum + deltaE00(cell, b[i]!).total, 0) / a.length;

const flat = (grid: readonly Lab[]): number[] => grid.flatMap((c) => [c.L, c.a, c.b]);
const dot = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, v, i) => sum + v * b[i]!, 0);

/** Solves the small symmetric system `m` x = `v` by elimination with pivoting; a column without a pivot gives 0. */
function solve(m: number[][], v: number[]): number[] {
  const n = v.length;
  const a = m.map((row, i) => [...row, v[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    [a[c], a[p]] = [a[p]!, a[c]!];
    if (Math.abs(a[c]![c]!) < 1e-9) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r]![c]! / a[c]![c]!;
      for (let k = c; k <= n; k++) a[r]![k]! -= f * a[c]![k]!;
    }
  }
  return a.map((row, i) => (Math.abs(row[i]!) < 1e-9 ? 0 : row[n]! / row[i]!));
}

export type Tried = { values: number[]; difference: number };

export class LookSearch {
  private readonly target: readonly Lab[];
  private readonly min: number;
  private readonly max: number;
  /** One column per slider: the change of every cell value for one unit of it. */
  private readonly columns: number[][] = [];
  private from: { values: number[]; cells: number[] };
  private readonly start: { values: number[]; cells: number[] };
  best: Tried;
  /** Steps in a row, after the sliders were measured, that were no better than the best so far. */
  stalled = 0;

  constructor(target: readonly Lab[], now: readonly Lab[], values: readonly number[], limits: { min: number; max: number } = { min: -100, max: 100 }) {
    this.target = target;
    this.min = limits.min;
    this.max = limits.max;
    this.start = { values: [...values], cells: flat(now) };
    this.from = this.start;
    this.best = { values: [...values], difference: gridDifference(target, now) };
  }

  /** The next values to render: one slider moved from the start until each was, then a step from the best. Null: no step is left. */
  next(): number[] | null {
    const k = this.columns.length;
    if (k < this.start.values.length) {
      const values = [...this.start.values];
      const at = values[k]!;
      values[k] = at + PROBE <= this.max ? at + PROBE : at - PROBE;
      return values;
    }
    const step = this.step();
    return step.every((v, i) => v === this.from.values[i]) ? null : step;
  }

  /** What the values from next() showed. */
  measured(values: readonly number[], now: readonly Lab[]): void {
    const cells = flat(now);
    const probing = this.columns.length < this.start.values.length;
    if (probing) {
      const k = this.columns.length;
      const moved = values[k]! - this.start.values[k]!;
      this.columns.push(cells.map((v, i) => (v - this.start.cells[i]!) / moved));
    } else {
      const d = values.map((v, i) => v - this.from.values[i]!);
      const size = dot(d, d);
      if (size > 0) {
        for (let i = 0; i < cells.length; i++) {
          const miss = cells[i]! - this.from.cells[i]! - this.columns.reduce((sum, c, k) => sum + c[i]! * d[k]!, 0);
          this.columns.forEach((c, k) => (c[i]! += (miss * d[k]!) / size));
        }
      }
    }
    const difference = gridDifference(this.target, now);
    const better = difference < this.best.difference;
    if (better) {
      this.best = { values: [...values], difference };
      this.from = { values: [...values], cells };
    }
    if (!probing) this.stalled = better ? 0 : this.stalled + 1;
  }

  /** Damped least squares from the best values; a slider that reaches its limit stays there and the others are solved again. */
  private step(): number[] {
    const miss = flat(this.target).map((v, i) => v - this.from.cells[i]!);
    const held = new Map<number, number>();
    for (;;) {
      const free = this.columns.map((_, k) => k).filter((k) => !held.has(k));
      const left = miss.map((v, i) => v - [...held].reduce((sum, [k, d]) => sum + this.columns[k]![i]! * d, 0));
      const gram = free.map((a) => free.map((b) => dot(this.columns[a]!, this.columns[b]!)));
      const damp = DAMPING * Math.max(...gram.map((row, i) => row[i]!), 1e-6);
      const d = solve(gram.map((row, i) => row.map((v, j) => (i === j ? v + damp : v))), free.map((k) => dot(this.columns[k]!, left)));
      const over = free.findIndex((k, i) => this.clamp(this.from.values[k]! + d[i]!) !== this.from.values[k]! + d[i]!);
      if (over < 0) return this.from.values.map((v, k) => (held.has(k) ? v + held.get(k)! : Math.round(v + d[free.indexOf(k)]!)));
      const k = free[over]!;
      held.set(k, this.clamp(this.from.values[k]! + d[over]!) - this.from.values[k]!);
      if (held.size === this.columns.length) return this.from.values.map((v, i) => v + held.get(i)!);
    }
  }

  private readonly clamp = (v: number): number => Math.min(this.max, Math.max(this.min, v));
}
