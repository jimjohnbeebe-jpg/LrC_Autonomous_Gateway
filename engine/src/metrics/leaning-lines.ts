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
// 4. How likely chance alone would give as good a run decides whether it is one; then the next building is sought.
// Positions are from the picture's middle, in heights. Pure functions; the limits are [inference], from drawn pictures.

import { readings, type Frame, type Reading } from "./straight-pieces.js";

export type { Frame } from "./straight-pieces.js";
export type Line = { x1: number; y1: number; x2: number; y2: number };
export type Building = { lines: [Line, Line]; confidence: number };
/**
 * Why a person must look before the lines are used. `chance`: so few lines agree that it can be chance; `buildings`: others
 * lean another way; `mixed`: many lines do not agree; `steep`: seen from so far below that a crooked building looks the same.
 */
export type Doubt = "chance" | "buildings" | "mixed" | "steep";
/** The clearest building, and the `others` that lean another way. */
export type Verticals = Building & { uncertain: Doubt | null; others: Building[] };
/** Why there are none: `pieces` lines near the vertical, `agree` of them in the best run, the longest over `longest` of the height. */
export type NoVerticals = { why: "no_lines" | "no_shared_lean" | "one_side" | "straight"; pieces: number; agree: number; longest: number };
type Found = { verticals: Verticals | null; missed: NoVerticals | null };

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
/** Pieces on one line are joined over a gap up to this. */
const GAP = 0.2;
/** Lines closer than this share of the width, such as both sides of a trunk, are one place. */
const PLACE = 0.03;
/** The two guides: this share of the width apart, seen over this much of the height, and one of them out of plumb by this slope (0.3 degrees). */
const MIN_APART = 0.1;
const MIN_GUIDE = 0.1;
const PLUMB = 0.005;
/** How many runs as good as the one found chance alone may be expected to give: for a sure answer, and for an uncertain one. */
const SURE = 0.05;
const PERHAPS = 0.5;
/** Beside a building that was found, two lines this long are another one. */
const LONG = 0.3;
/** Two or three lines prove nothing by their number: they must then be nearly all there is, and long. */
const CLEAN = { share: 0.8, cover: 0.4 } as const;
/** A sure building has this share of all lines, by length; and leans less than this seen from below: about 40 degrees up with a 24 mm lens. */
const MOST = 0.75;
const STEEP = 0.8;
/** Slopes that differ by less than this are one lean. */
const OTHER_LEAN = 0.03;
const MAX_BUILDINGS = 4;

const total = (lines: readonly Seen[]): number => lines.reduce((n, l) => n + l.cover, 0);
const slopeAt = (l: Lean, c: number): number => l.lean + l.converge * c;
/** Where a line of this lean through (u, v) crosses the middle row. */
const crossing = (l: Lean, { u, v }: Seen): number => (u - l.lean * v) / (1 + l.converge * v);
const agrees = (l: Lean, s: Seen): boolean => Math.abs(s.slope - slopeAt(l, crossing(l, s))) <= s.tol;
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

/** `a` and `b` as one line, or null when they do not follow one another on one. */
function follow(a: Seen, b: Seen): Seen | null {
  const gap = Math.max(a.top - b.bottom, b.top - a.bottom);
  if (gap < -0.01 || gap > GAP || Math.abs(a.slope - b.slope) > a.tol + b.tol) return null;
  const down = b.v - a.v;
  const link = (b.u - a.u) / down;
  if (Math.abs(link - a.slope) > Math.min(a.tol, 0.7 * a.tol) + 0.004 / Math.abs(down)) return null;
  const cover = a.cover + b.cover;
  const far = Math.abs(down) * cover;
  const slope = (a.cover ** 2 * a.slope + b.cover ** 2 * b.slope + far * link) / (a.cover ** 2 + b.cover ** 2 + far);
  const v = (a.v * a.cover + b.v * b.cover) / cover;
  const u = (a.cover * (a.u + slope * (v - a.v)) + b.cover * (b.u + slope * (v - b.v))) / cover;
  return { u, v, slope, cover, top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom), tol: Math.max(SURE_SLOPE, 0.8 * Math.min(a.tol, b.tol)) };
}

/** Pieces that follow one another joined, the longest first: a wall between its floors, or a column of windows. */
function joined(lines: readonly Seen[]): Seen[] {
  const left = [...lines].sort((a, b) => b.cover - a.cover);
  const out: Seen[] = [];
  while (left.length > 0) {
    let line = left.shift()!;
    for (let i = 0; i < left.length; i++) {
      const longer = follow(line, left[i]!);
      if (!longer) continue;
      line = longer;
      left.splice(i, 1);
      i = -1;
    }
    out.push(line);
  }
  return out;
}

/** The run of lines side by side that share a lean best, those inside it that do not counting against it. */
function bestRun(lines: readonly Seen[], width: number): { lean: Lean; inside: Seen[] } | null {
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
  return inside.length > 0 ? { lean: refined(best.lean, inside, width), inside } : null;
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

/** The buildings, one after the other, each sought among the lines the ones before left. */
function runs(lines: readonly Seen[], width: number): Run[] {
  const out: Run[] = [];
  let left = [...lines];
  while (out.length < MAX_BUILDINGS && left.length > 1) {
    const run = bestRun(left, width);
    if (!run) break;
    const agree = run.inside.filter((s) => agrees(run.lean, s));
    out.push({ ...run, agree, cover: total(agree), chance: byChance(run.lean, run.inside, lines, width), guides: guidesOf(run.lean, agree, width) });
    const inside = new Set(run.inside);
    left = left.filter((s) => !inside.has(s));
  }
  return out;
}

/** The leaning verticals in one picture, given at one or more sizes; or why there are none. */
export const leaningVerticals = (frames: readonly Frame[]): Found => verticalsIn(frames.flatMap(readings));

export function verticalsIn(all: readonly Reading[]): Found {
  const width = all[0]!.width / all[0]!.height;
  const lines = joined(lasting(all));
  const found = runs(lines, width);
  const share = (r: Run): number => r.cover / total(lines);
  const none = (why: NoVerticals["why"]): Found => ({ verticals: null, missed: { why, pieces: lines.length, agree: found[0]?.agree.length ?? 0, longest: Math.round(100 * Math.max(0, ...lines.map((s) => s.cover))) / 100 } });
  if (found.length === 0) return none("no_lines");
  const usable = found.flatMap((r) => (r.guides ? [{ ...r, guides: r.guides, shortest: Math.min(r.guides.a.cover, r.guides.b.cover) }] : []));
  if (usable.length === 0) return none("one_side");
  for (const r of usable) if (share(r) >= CLEAN.share && r.shortest >= CLEAN.cover) r.chance = 0;
  const [main] = usable.filter((r) => r.chance <= PERHAPS).sort((a, b) => b.cover - a.cover);
  if (!main) return none("no_shared_lean");
  const ends = (r: (typeof usable)[number]): number[] => [r.guides.a.c, r.guides.b.c];
  const others = usable.filter((r) => r !== main && (r.chance <= PERHAPS || r.shortest >= LONG) && ends(r).some((c) => Math.abs(slopeAt(r.lean, c) - slopeAt(main.lean, c)) >= OTHER_LEAN));
  const uncertain = others.length > 0 ? "buildings" : main.chance > SURE ? "chance" : Math.abs(main.lean.converge) > STEEP ? "steep" : share(main) < MOST ? "mixed" : null;
  if (others.length === 0 && ends(main).every((c) => Math.abs(slopeAt(main.lean, c)) < PLUMB)) return none(main.chance > SURE ? "no_shared_lean" : "straight");
  const building = (r: (typeof usable)[number]): Building => {
    const line = ({ c, top, bottom }: Edge): Line => {
      const x = (v: number): number => Math.min(1, Math.max(0, (c + slopeAt(r.lean, c) * v) / width + 0.5));
      return { x1: x(top), y1: top + 0.5, x2: x(bottom), y2: bottom + 0.5 };
    };
    return { lines: [line(r.guides.a), line(r.guides.b)], confidence: Math.round(100 * (r.cover / total(r.inside))) / 100 };
  };
  return { verticals: { ...building(main), uncertain, others: others.map(building) }, missed: null };
}
