// Drawn buildings for the search for leaning verticals (issue #364). A drawing is told where its walls lean, so a test knows
// the answer; it is no claim about how photos look. Jim's own photo is private and not in the repo.

export type Shade = (x: number, y: number) => number;
/** `lean` and `converge`: a vertical that is at x = c (from the middle, in widths) on the middle row has slope lean + converge * c, in widths per height. */
export type Scene = { width: number; height: number; lean: number; converge: number };
/** A tower between `from` and `to` on the middle row, from `top` (0-1 of the height, where its roof is) down to `foot`. */
export type Tower = { from: number; to: number; top: number; foot?: number; wall: number; window: number; louvres?: Louvres };
/** Slats all over the wall in place of windows: `period` in pixels down, `fall` in pixels down per pixel to the right, `depth` in levels. */
export type Louvres = { period: number; fall: number; depth: number };

/** Towers that lean each their own way, as on Jim's photo: `leans[i]`, the slope of tower i in pixels, sideways per down. */
export function ownLeans(size: { width: number; height: number }, all: readonly Tower[], leans: readonly number[], options: { columns?: number; floors?: number; grain?: number } = {}): Shade {
  const lean = (i: number): number => (leans[i]! * size.height) / size.width;
  const each = all.map((t, i) => towers({ ...size, lean: lean(i), converge: 0 }, [t], options));
  const sky = towers({ ...size, lean: 0, converge: 0 }, [], options);
  return (x, y) => {
    const [u, v] = [(x + 0.5) / size.width - 0.5, (y + 0.5) / size.height - 0.5];
    const i = all.findIndex((t, n) => u - lean(n) * v >= t.from && u - lean(n) * v < t.to && v + 0.5 >= t.top);
    return (each[i] ?? sky)(x, y);
  };
}

/** Windows in `columns` and floors, over a sky that gets lighter downward, with grain. */
export function towers({ width, height, lean, converge }: Scene, all: readonly Tower[], options: { columns?: number; floors?: number; grain?: number } = {}): Shade {
  const { columns = 9, floors = 34, grain = 14 } = options;
  let seed = 11;
  const noise = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * grain;
  return (px, py) => {
    const [x, y] = [(px + 0.5) / width - 0.5, (py + 0.5) / height - 0.5];
    const c = (x - lean * y) / (1 + converge * y);
    const t = all.find((one) => c >= one.from && c < one.to && y + 0.5 >= one.top && y + 0.5 < (one.foot ?? 1));
    if (!t) return 190 + 40 * y + noise();
    if (t.louvres) {
      const { period, fall, depth } = t.louvres;
      return t.wall + ((((py - fall * px) / period) % 1) + 1) % 1 * depth - depth / 2 + noise();
    }
    const [u, v] = [((c - t.from) / (t.to - t.from)) * columns, (y + 0.5) * floors];
    const glass = u % 1 > 0.25 && u % 1 < 0.75 && v % 1 > 0.3 && v % 1 < 0.8;
    // Panes differ, as curtains and reflections do.
    return (glass ? t.window + 25 * Math.sin(Math.floor(u) * 12.9 + Math.floor(v) * 78.2) : t.wall) + noise();
  };
}
