// Places where a measured mask is stronger or weaker than its shape can be (issue #400, `npm run maskxray:check`). A linear
// mask is as strong all along a line, a radial one all along an oval, whatever the photo shows there. So each place is
// compared with the middle value of the places that must be equally strong. The mean and the variation of whole rows, which
// the check looked at before, passed a picture with white patches in it [reported by the parity lead thread, 2026-12-28].

/** A place counts as off from this difference in strength (0-1) [inference: a step of grey one sees at a glance]. */
const OFF = 0.12;
/** The picture is averaged over squares of this many pixels first, so that speckle does not count. */
const CELL = 4;

export type Evenness = { off_pct: number; worst: { x: number; y: number; strength: number; expected: number } | null };

/** `line`: a number that is the same for all places that must be equally strong, from x and y, 0-1 each; places within `width` of each other count as one line. */
export function evenness(strength: ArrayLike<number>, w: number, h: number, line: (x: number, y: number) => number, width = 0.01): Evenness {
  const cells: Array<{ x: number; y: number; strength: number; line: number }> = [];
  for (let top = 0; top + CELL <= h; top += CELL) {
    for (let left = 0; left + CELL <= w; left += CELL) {
      let sum = 0;
      for (let y = top; y < top + CELL; y++) for (let x = left; x < left + CELL; x++) sum += strength[y * w + x] as number;
      const [x, y] = [(left + CELL / 2) / w, (top + CELL / 2) / h];
      cells.push({ x, y, strength: sum / CELL ** 2, line: Math.round(line(x, y) / width) });
    }
  }
  const lines = new Map<number, number[]>();
  for (const c of cells) lines.set(c.line, [...(lines.get(c.line) ?? []), c.strength]);
  const middle = new Map([...lines].map(([key, all]) => [key, all.sort((a, b) => a - b)[Math.floor(all.length / 2)] as number]));
  let off = 0;
  let worst: Evenness["worst"] = null;
  for (const c of cells) {
    const expected = middle.get(c.line) as number;
    const by = Math.abs(c.strength - expected);
    if (by > OFF) off++;
    if (by > OFF && (worst === null || by > Math.abs(worst.strength - worst.expected))) worst = { x: c.x, y: c.y, strength: c.strength, expected };
  }
  return { off_pct: Math.round((off / cells.length) * 10_000) / 100, worst };
}
