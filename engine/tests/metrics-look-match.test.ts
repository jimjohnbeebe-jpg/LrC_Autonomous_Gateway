// metrics\look-match.ts (issue #360): the search for the slider values that make one render look like another, on made-up sliders.

import { describe, expect, it } from "vitest";
import { LookSearch, type Lab } from "../src/metrics/index.js";

const CELLS = Array.from({ length: 40 }, (_, i) => i / 39);
/** A ramp the sliders bend: shift, slope, and one that lifts the dark end; `bend` makes the answer less than linear. */
const seen = (v: readonly number[], bend = 0): Lab[] =>
  CELLS.map((x) => {
    const move = 0.2 * v[0]! + 0.3 * v[1]! * (x - 0.5) + 0.2 * v[2]! * (1 - x) ** 2;
    return { L: 20 + 60 * x + move - bend * move * Math.abs(move), a: 5, b: -5 };
  });

function run(target: readonly Lab[], bend = 0, start = [0, 0, 0], renders = 12): { search: LookSearch; used: number; tried: number[][] } {
  const search = new LookSearch(target, seen(start, bend), start);
  const tried: number[][] = [];
  while (tried.length < renders && search.best.difference > 0.3 && search.stalled < 2) {
    const values = search.next();
    if (!values) break;
    tried.push(values);
    search.measured(values, seen(values, bend));
  }
  return { search, used: tried.length, tried };
}

describe("LookSearch", () => {
  it("moves each slider once, then lands on the values", () => {
    const { search, used, tried } = run(seen([30, -40, 20]));
    expect(tried.slice(0, 3)).toEqual([[25, 0, 0], [0, 25, 0], [0, 0, 25]]);
    expect(used).toBeLessThanOrEqual(5);
    expect(search.best.difference).toBeLessThan(0.5);
  });
  it("gets close when the sliders do not answer in proportion", () => {
    const target = seen([50, -40, 30], 0.02);
    const { search } = run(target, 0.02);
    expect(search.best.difference).toBeLessThan(0.7);
  });
  it("stays inside the limits and solves the other sliders again", () => {
    const { tried, search } = run(seen([160, 20, 0]));
    expect(tried.flat().every((v) => v >= -100 && v <= 100 && Number.isInteger(v))).toBe(true);
    expect(search.best.values[0]).toBe(100);
  });
  it("probes downward from the top of a slider", () => {
    const search = new LookSearch(seen([0, 0, 0]), seen([90, 0, 0]), [90, 0, 0]);
    expect(search.next()).toEqual([65, 0, 0]);
  });
  it("keeps a slider that does nothing where it was, and stops when nothing helps", () => {
    const dead = (v: readonly number[]) => seen([v[0]!, 0, 0]);
    const search = new LookSearch(seen([40, 0, 0]), dead([0, 0]), [0, 0]);
    for (let i = 0; i < 3; i++) {
      const v = search.next()!;
      search.measured(v, dead(v));
    }
    expect(search.best.values).toEqual([expect.any(Number), 0]);
    expect(search.best.difference).toBeLessThan(0.5);
    const none = new LookSearch(seen([40, 0, 0]), seen([0, 0, 0]), [0]);
    none.measured(none.next()!, seen([0, 0, 0]));
    expect(none.next()).toBeNull();
  });
});
