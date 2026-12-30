// The leaning verticals of buildings in a preview, for Guided Upright (issues #309, #364).
//
// Jim's two test sessions failed on what came before [handle: docs\reports\phase11\CROP-UPRIGHT-363.md "The test session",
// "The second session"]: one lean was sought for the whole picture, in one reading of it, but his towers each lean their own
// way, and the JPEG's noise decided. So now:
// 1. The picture is read at two sizes and three averagings (straight-pieces.ts). A line counts when at least two readings
//    show it: noise does not stay in place.
// 2. Pieces that follow one another on one line are one line, known the better for its length.
// 3. A building is a run of lines side by side that share a lean, those between them that do not counting against it.
//    Verticals of one building meet in a point once the camera is tilted, so slope = lean + converge * c, c being where a
//    line crosses the middle row: a straight line in (c, slope), found by trying pairs of lines.
// 4. Two lines are given as the answer only where one lean fits the whole picture and chance is ruled out. Everywhere else
//    the clearest single lines are offered, for whoever sees the picture to pick two of one building: which edges belong
//    together is what the numbers cannot say.
// Positions are from the picture's middle, in heights. Pure functions; the limits are [inference], from drawn pictures.

import { readings, type Frame, type Reading } from "./straight-pieces.js";

export type { Frame } from "./straight-pieces.js";
export type Line = { x1: number; y1: number; x2: number; y2: number };
export type Verticals = { lines: [Line, Line]; confidence: number };
/**
 * Why the lines are offered to pick from. `chance`: so few agree that it can be chance; `buildings`: some lean one way, some
 * another; `mixed`: many, or a long one, do not agree; `steep`: seen from so far below that a crooked building looks the same.
 */
export type Doubt = "chance" | "buildings" | "mixed" | "steep";
/** Single clear lines from left to right. */
export type PickTwo = { why: Doubt; lines: Line[] };
/** Why there are none: `pieces` lines near the vertical, `agree` of them in the best run, the longest over `longest` of the height. */
export type NoVerticals = { why: "no_lines" | "one_side" | "straight"; pieces: number; agree: number; longest: number };
export type Found = { verticals: Verticals | null; pick_two: PickTwo | null; no_verticals: NoVerticals | null };

/** `tol`: how far the slope may be off; `cover`: the share of the height it was seen on. */
type Seen = { u: number; v: number; slope: number; tol: number; top: number; bottom: number; cover: number };
type Lean = { lean: number; converge: number };
type Edge = { c: number; from: number; top: number; bottom: number; cover: number };
type Run = { lean: Lean; inside: Seen[]; agree: Seen[]; cover: number; chance: number; guides: { a: Edge; b: Edge } | null };

/** The least a slope may be off, and the pixels an end of a line may be off. */
const SURE_SLOPE = 0.008;
const END_PIXELS = 1.2;
/** Two readings show one line when they are this close, in heights. */
const SAME_LINE = 0.007;
const IN_READINGS = 2;
/** Pieces on one line are joined over a gap up to this; a line that is shown, so that it stays on one edge, over a short one. */
const GAP = 0.2;
/** How far, in heights, the middle of a piece may be beside the line it is joined to. */
const ON_LINE = 0.004;
const SHORT_GAP = 0.03;
/** Lines closer than this share of the width, such as both sides of a trunk, are one place. */
const PLACE = 0.03;
/** The two guides: this share of the width apart, seen over this much of the height, and one of them out of plumb by this slope (0.3 degrees). */
const MIN_APART = 0.1;
const MIN_GUIDE = 0.1;
const PLUMB = 0.005;
/** How many runs as good as the one found chance alone may be expected to give: for a sure answer, and for an uncertain one. */
const SURE = 0.01; // at 0.05 a street sign's pole was one of two sure lines on a photo of Jim's [handle: docs\reports\phase11\CROP-UPRIGHT-363.md "The second session"]
const PERHAPS = 0.5;
/** Beside a building that was found, two lines this long are another one, and one that leans another way casts doubt. */
const LONG = 0.3;
/** Two or three lines prove nothing by their number: they must then be nearly all there is, and long. */
const CLEAN = { share: 0.8, cover: 0.4 } as const;
/** A sure building has this share of all lines, by length; and leans less than this seen from below: about 40 degrees up with a 24 mm lens. */
const MOST = 0.5;
const STEEP = 0.8;
/** Slopes that differ by less than this are one lean. */
const OTHER_LEAN = 0.03;
/** A line that differs by more from the verticals beside it is no vertical, such as the edge of a roof: it does not count in a building's share. */
const NO_VERTICAL = 0.2;
/** Lines to pick from: at most this many, each seen over this much of the height, this share of the width from the next. */
const MOST_LINES = 8;
const CLEAR = 0.1;
const APART = 0.012;

const total = (lines: readonly Seen[]): number => lines.reduce((n, l) => n + l.cover, 0);
const slopeAt = (l: Lean, c: number): number => l.lean + l.converge * c;
/** Where a line of this lean through (u, v) crosses the middle row. */
const crossing = (l: Lean, { u, v }: Seen): number => (u - l.lean * v) / (1 + l.converge * v);
/** How far a line's slope is from that of a vertical of this lean at its place. */
const off = (l: Lean, s: Seen): number => Math.abs(s.slope - slopeAt(l, crossing(l, s)));
const agrees = (l: Lean, s: Seen): boolean => off(l, s) <= s.tol;
/** Steeper than this and two walls would cross inside the picture. */
const possible = (l: Lean): boolean => Math.abs(l.converge) <= 1.6 && Math.abs(l.lean) <= 0.45;

/** The lines at least two readings show, each the mean of what they saw. */
function lasting(all: readonly Reading[]): Seen[] {
  const seen = all.flatMap(({ width, height, pieces }, reading) =>
    pieces.map((p) => ({
      reading, u: (p.x0 + 0.5 - width / 2) / height, v: (p.y0 + 0.5) / height - 0.5, slope: p.slope, tol: Math.max(SURE_SLOPE, END_PIXELS / p.length),
      top: p.top / height - 0.5, bottom: (p.bottom + 1) / height - 0.5, cover: p.length / height,
    })),
  );
  const groups: Array<typeof seen> = [];
  for (const s of seen.sort((a, b) => b.cover - a.cover)) {
    const same = groups.find(([g]) => Math.abs(g!.u + g!.slope * (s.v - g!.v) - s.u) < SAME_LINE && Math.abs(g!.slope - s.slope) <= g!.tol + s.tol && s.bottom > g!.top && s.top < g!.bottom);
    if (same) same.push(s);
    else groups.push([s]);
  }
  return groups.flatMap((group) => {
    if (new Set(group.map((s) => s.reading)).size < IN_READINGS) return [];
    const { reading: _, ...longest } = group[0]!;
    const like = group.filter((s) => s.cover >= 0.6 * longest.cover);
    const mean = (of: (s: Seen) => number): number => like.reduce((n, s) => n + s.cover * of(s), 0) / total(like);
    return [{ ...longest, slope: mean((s) => s.slope), u: mean((s) => s.u + s.slope * (longest.v - s.v)) }];
  });
}

/** The line through all the pieces, or null when one of them does not lie on it, or leans another way than its own length leaves open. */
function through(pieces: readonly Seen[]): Seen | null {
  const cover = total(pieces);
  const mean = (of: (s: Seen) => number): number => pieces.reduce((n, s) => n + s.cover * of(s), 0) / cover;
  const [u, v] = [mean((s) => s.u), mean((s) => s.v)];
  // Least squares, each piece being all the points along it.
  const down = mean((s) => (s.v - v) ** 2 + s.cover ** 2 / 12);
  const slope = mean((s) => (s.v - v) * (s.u - u) + (s.slope * s.cover ** 2) / 12) / down;
  if (pieces.some((s) => Math.abs(s.slope - slope) > s.tol || Math.abs(u + slope * (s.v - v) - s.u) > ON_LINE)) return null;
  const tol = Math.max(SURE_SLOPE, 0.8 * Math.min(...pieces.map((s) => s.tol)));
  return { u, v, slope, cover, tol, top: Math.min(...pieces.map((s) => s.top)), bottom: Math.max(...pieces.map((s) => s.bottom)) };
}

/** Pieces that follow one another on one line joined, the longest first: a wall between its floors, or a column of windows. */
function joined(lines: readonly Seen[], gap: number): Seen[] {
  const left = [...lines].sort((a, b) => b.cover - a.cover);
  const out: Seen[] = [];
  while (left.length > 0) {
    const pieces = [left.shift()!];
    let line = pieces[0]!;
    for (let i = 0; i < left.length; i++) {
      const next = left[i]!;
      const between = Math.min(...pieces.map((p) => Math.max(p.top - next.bottom, next.top - p.bottom)));
      if (between > gap || pieces.some((p) => p.top < next.bottom - 0.01 && next.top < p.bottom - 0.01)) continue;
      const longer = through([...pieces, next]);
      if (!longer) continue;
      line = longer;
      pieces.push(next);
      left.splice(i, 1);
      i = -1;
    }
    out.push(line);
  }
  return out;
}

/** The run of lines side by side that share a lean best, those inside it that do not counting against it. */
function bestRun(lines: readonly Seen[], width: number): { lean: Lean; inside: Seen[]; before: Seen[]; after: Seen[] } | null {
  const at = (s: Seen): number => s.u - s.slope * s.v;
  const row = [...lines].sort((a, b) => at(a) - at(b));
  let best = { score: 0, lean: { lean: 0, converge: 0 }, from: 0, to: -1 };
  const consider = (lean: Lean): void => {
    if (!possible(lean)) return;
    let [score, from] = [0, 0];
    row.forEach((s, i) => {
      if (score <= 0) [score, from] = [0, i];
      score += agrees(lean, s) ? s.cover : -s.cover;
      if (score > best.score) best = { score, lean, from, to: i };
    });
  };
  const longest = [...lines].sort((a, b) => b.cover - a.cover).slice(0, 50);
  longest.forEach((p, i) => {
    consider({ lean: p.slope, converge: 0 });
    for (const q of longest.slice(i + 1)) {
      const apart = at(p) - at(q);
      if (Math.abs(apart) < 0.7 * MIN_APART * width) continue;
      const converge = (p.slope - q.slope) / apart;
      consider({ lean: p.slope - converge * at(p), converge });
    }
  });
  const inside = row.slice(best.from, best.to + 1);
  return inside.length > 0 ? { lean: refined(best.lean, inside, width), inside, before: row.slice(0, best.from), after: row.slice(best.to + 1) } : null;
}

/** The lean fitted to all lines that agree with it, the longer ones counting more. */
function refined(first: Lean, lines: readonly Seen[], width: number): Lean {
  let lean = first;
  for (let round = 0; round < 3; round++) {
    const on = lines.filter((s) => agrees(lean, s)).map((s) => ({ c: crossing(lean, s), slope: s.slope, w: s.cover ** 2 }));
    const n = on.reduce((sum, s) => sum + s.w, 0);
    const [c, m] = [on.reduce((sum, s) => sum + s.w * s.c, 0) / n, on.reduce((sum, s) => sum + s.w * s.slope, 0) / n];
    const spread = on.reduce((sum, s) => sum + s.w * (s.c - c) ** 2, 0);
    const converge = spread > n * (0.015 * width) ** 2 ? on.reduce((sum, s) => sum + s.w * (s.c - c) * (s.slope - m), 0) / spread : lean.converge;
    const next = { lean: m - converge * c, converge };
    if (!(n > 0) || !possible(next)) break;
    lean = next;
  }
  return lean;
}

/**
 * How many runs as good as this one could be expected if each place in the picture leaned its own way: the pairs of places
 * times the chance that so many of the run's other places agree with one of them (a contrario, as line finders judge a line).
 */
function byChance(lean: Lean, inside: readonly Seen[], all: readonly Seen[], width: number): number {
  const places: Seen[][] = [];
  let last = -Infinity;
  for (const { s, c } of inside.map((s) => ({ s, c: crossing(lean, s) })).sort((a, b) => a.c - b.c)) {
    if (c - last > PLACE * width) [last] = [c, places.push([])];
    places.at(-1)!.push(s);
  }
  const n = places.length;
  if (n < 3) return Infinity;
  const slopes = all.map((s) => s.slope).sort((a, b) => a - b);
  const part = (f: number): number => slopes[Math.floor(f * (slopes.length - 1))]!;
  const spread = Math.min(0.7, Math.max(0.15, 1.25 * (part(0.9) - part(0.1))));
  const k = places.filter((p) => total(p.filter((s) => agrees(lean, s))) > total(p) / 2).length;
  const chance = places.reduce((sum, p) => sum + Math.min(0.95, (2 * p.reduce((a, s) => (s.cover > a.cover ? s : a)).tol) / spread), 0) / n;
  let [tail, term] = [0, (1 - chance) ** (n - 2)];
  for (let i = 0; i <= n - 2; i++) {
    if (i >= k - 2) tail += term;
    term *= ((n - 2 - i) / (i + 1)) * (chance / (1 - chance));
  }
  const everywhere = Math.max(n, new Set(all.map((s) => Math.round((s.u - s.slope * s.v) / (PLACE * width)))).size);
  return ((everywhere * (everywhere - 1)) / 2) * tail;
}

/** The run's two edges to take as guides: far apart, and seen over much of the height. */
function guidesOf(lean: Lean, agree: readonly Seen[], width: number): Run["guides"] {
  const edges: Edge[] = [];
  for (const { s, c } of agree.map((s) => ({ s, c: crossing(lean, s) })).sort((a, b) => a.c - b.c)) {
    const last = edges.at(-1);
    if (last && c - last.from <= 0.006) Object.assign(last, { top: Math.min(last.top, s.top), bottom: Math.max(last.bottom, s.bottom), cover: last.cover + s.cover });
    else edges.push({ c, from: c, top: s.top, bottom: s.bottom, cover: s.cover });
  }
  let best: { a: Edge; b: Edge; score: number } | null = null;
  const long = edges.filter((e) => e.cover >= MIN_GUIDE);
  long.forEach((a, i) => {
    for (const b of long.slice(i + 1)) {
      const score = (b.c - a.c) * Math.min(a.cover, b.cover);
      if (b.c - a.c >= MIN_APART * width && (!best || score > best.score)) best = { a, b, score };
    }
  });
  return best;
}

/** The buildings: the best run, then those to its left and those to its right, so that no run reaches across another one. */
function runs(all: readonly Seen[], width: number, among: readonly Seen[] = all): Run[] {
  const run = among.length > 1 ? bestRun(among, width) : null;
  if (!run) return [];
  const { lean, inside, before, after } = run;
  const agree = inside.filter((s) => agrees(lean, s));
  const own = { lean, inside, agree, cover: total(agree), chance: byChance(lean, inside, all, width), guides: guidesOf(lean, agree, width) };
  return [own, ...runs(all, width, before), ...runs(all, width, after)];
}

/** The leaning verticals in one picture, given at one or more sizes; or single lines to pick from; or why there are none. */
export const leaningVerticals = (frames: readonly Frame[]): Found => verticalsIn(frames.flatMap(readings));

/** Up to MOST_LINES clear lines, spread over the width: the runs' own guides first, then the longest of each part of it. */
function clearLines(all: readonly Seen[], found: readonly Run[], width: number): Seen[] {
  const long = joined(all, SHORT_GAP).filter((s) => s.cover >= CLEAR).sort((a, b) => b.cover - a.cover);
  const at = (s: Seen): number => s.u / width + 0.5;
  const out: Seen[] = [];
  const add = (s: Seen | undefined): void => {
    const near = (o: Seen): boolean => Math.abs(o.u + o.slope * ((s!.v + o.v) / 2 - o.v) - s!.u - s!.slope * ((s!.v + o.v) / 2 - s!.v)) < APART * width;
    if (s && out.length < MOST_LINES && !out.some(near)) out.push(s);
  };
  for (const r of found) {
    for (const e of r.guides ? [r.guides.a, r.guides.b] : []) add(long.find((s) => Math.abs(crossing(r.lean, s) - e.c) <= 0.01 && agrees(r.lean, s)));
  }
  for (const round of [0, 1]) for (let part = 0; part < MOST_LINES; part++) add(long.filter((s) => Math.floor(at(s) * MOST_LINES) === part)[round]);
  return out.sort((a, b) => a.u - b.u);
}

export function verticalsIn(all: readonly Reading[]): Found {
  const width = all[0]!.width / all[0]!.height;
  const seen = lasting(all);
  const lines = joined(seen, GAP);
  const found = runs(lines, width);
  const share = (r: Run): number => r.cover / total(lines.filter((s) => off(r.lean, s) < NO_VERTICAL));
  const at = (v: number): number => Math.min(1, Math.max(0, v / width + 0.5));
  const usable = found.flatMap((r) => (r.guides ? [{ ...r, guides: r.guides, shortest: Math.min(r.guides.a.cover, r.guides.b.cover) }] : []));
  for (const r of usable) if (share(r) >= CLEAN.share && r.shortest >= CLEAN.cover) r.chance = 0;
  const likely = usable.filter((r) => r.chance <= PERHAPS || r.shortest >= LONG).sort((a, b) => b.cover - a.cover);
  const main = likely.find((r) => r.chance <= PERHAPS);
  const doubt = ((): Doubt | null => {
    if (!main) return "chance";
    if (likely.some((r) => r !== main && [r.guides.a.c, r.guides.b.c].some((c) => Math.abs(slopeAt(r.lean, c) - slopeAt(main.lean, c)) >= OTHER_LEAN))) return "buildings";
    if (main.chance > SURE) return "chance";
    if (Math.abs(main.lean.converge) > STEEP) return "steep";
    return share(main) < MOST || lines.some((s) => s.cover >= LONG && off(main.lean, s) >= OTHER_LEAN) ? "mixed" : null;
  })();
  const none = (why: NoVerticals["why"]): Found => ({ verticals: null, pick_two: null, no_verticals: { why, pieces: lines.length, agree: found[0]?.agree.length ?? 0, longest: Math.round(100 * Math.max(0, ...lines.map((s) => s.cover))) / 100 } });
  if (main && !doubt) {
    const { a, b } = main.guides;
    if ([a, b].every(({ c }) => Math.abs(slopeAt(main.lean, c)) < PLUMB)) return none("straight");
    const line = ({ c, top, bottom }: Edge): Line => ({ x1: at(c + slopeAt(main.lean, c) * top), y1: top + 0.5, x2: at(c + slopeAt(main.lean, c) * bottom), y2: bottom + 0.5 });
    return { verticals: { lines: [line(a), line(b)], confidence: Math.round(100 * share(main)) / 100 }, pick_two: null, no_verticals: null };
  }
  const clear = clearLines(seen, usable.sort((a, b) => a.chance - b.chance), width);
  if (clear.length === 0) return none("no_lines");
  if (clear.at(-1)!.u - clear[0]!.u < MIN_APART * width) return none("one_side");
  const line = ({ u, v, slope, top, bottom }: Seen): Line => ({ x1: at(u + slope * (top - v)), y1: Math.max(0, top + 0.5), x2: at(u + slope * (bottom - v)), y2: Math.min(1, bottom + 0.5) });
  return { verticals: null, pick_two: { why: doubt ?? "chance", lines: clear.map(line) }, no_verticals: null };
}
