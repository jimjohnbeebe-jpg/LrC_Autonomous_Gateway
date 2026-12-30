// The leaning verticals of a building in a preview, for Guided Upright (issues #309, #364). Jim's test photo, three towers that
// lean inward, gave none with upstream's method, which wanted one edge down 65 % of the picture among the six strongest of
// each row [handle: docs\reports\phase11\CROP-UPRIGHT-363.md "The test session"]. This one collects the short straight
// pieces of all edges and looks for the lean most of them share.
//
// Verticals of a building meet in one point once the camera is tilted. A line through a point (vx, vy) that is at x = c on the
// picture's middle row has slope (c - vx) / (middle - vy), so slope = lean + converge * c for all of them: a straight
// line in (c, slope), found by trying pairs of pieces and keeping the pair most others agree with. Trunks, poles and people
// lean each their own way and do not agree. Pure functions of the luma; the limits are [inference], from drawn pictures.

export type Frame = { width: number; height: number; data: Float64Array };
export type Line = { x1: number; y1: number; x2: number; y2: number };

/** A straight piece of an edge: x = x0 + slope * (y - y0) from row `top` to `bottom`. */
type Piece = { x0: number; y0: number; slope: number; top: number; bottom: number; length: number };
type Lean = { lean: number; converge: number };
/** Pieces of one edge joined: `c` is its x on the middle row, `covered` the rows it was seen on. */
type Edge = { c: number; slope: number; top: number; bottom: number; covered: number; pieces: Piece[] };

type Found = { verticals: Verticals | null; missed: NoVerticals | null };
/** `uncertain`: chance alone could give as much agreement, so a person must see the lines on walls before they are used. */
export type Verticals = { lines: [Line, Line]; confidence: number; uncertain: boolean };
/** Why there are none: `pieces` straight pieces near the vertical, `agree` of them on one lean, joined to `edges`, the longest over `longest` of the height. */
export type NoVerticals = { why: "no_lines" | "no_shared_lean" | "one_side" | "straight"; pieces: number; agree: number; edges: number; longest: number };

/** Levels per pixel a wall must differ by from what is beside it: haze is weak, noise weaker still. */
const MIN_STEP = 3;
/** Slope (sideways per down) up to which a line is near the vertical: 31 degrees. */
const MAX_SLOPE = 0.6;
/** How far a pixel's own direction may be from its piece's, in radians: single pixels are rough. */
const SAME_WAY = 0.3;
const MIN_PIECE = 0.04;
/**
 * Rows averaged before the search, one try after the other. Slats, blinds and small windows can have steps stronger than the
 * walls' own and ten times as many; averaged down the picture they cancel, and an edge near the vertical stays [handle:
 * docs\reports\phase11\CROP-UPRIGHT-363.md "The test session"].
 */
const AVERAGED = [1, 15, 31] as const;
/** Averaging draws noise out into streaks about as long as itself: a piece must be longer than that by this factor. */
const OVER_STREAK = 2.5;
/** The two guides must be this share of the width apart, and one of them out of plumb by this slope (0.3 degrees). */
const MIN_APART = 0.18;
const PLUMB = 0.005;
/** A guide's rows, as a share of the height. */
const MIN_GUIDE = 0.15;
/** Pieces closer than this share of the width, such as both sides of one trunk, are one place. */
const PLACE = 0.03;
/** How many shared leans as good as the one found pure chance may be expected to give. */
const BY_CHANCE = 0.05;
/**
 * Up to here the two lines are given as uncertain. On drawn pictures it finds up to 13 more towers in a hundred, all of them
 * right, but doubles the pictures without a building that give lines, so it is no limit for a sure answer [handle: docs\
 * reports\phase11\CROP-UPRIGHT-363.md "The test session"].
 */
const PERHAPS = 0.15;
/** Judged on all pieces, then on the long ones alone (shares of the height): leaves and twigs in front of a tower are many, but short. */
const LONGER_THAN = [0, 0.1, 0.2, 0.3] as const;
/** Two or three walls prove nothing by their number: they must then be nearly all there is, and long. */
const CLEAN = { share: 0.8, covered: 0.4 } as const;

/** Smoothed with 1 4 6 4 1 both ways: a hard edge that leans a little is a staircase, and each stair would end a piece. */
function smooth({ width, height, data }: Frame): Float64Array {
  const pass = (from: Float64Array, stride: number, along: (i: number) => number, size: number): Float64Array =>
    from.map((v, i) => {
      const [at, before, after] = [along(i), Math.min(2, along(i)), Math.min(2, size - 1 - along(i))];
      if (at === 0 || at === size - 1) return v;
      return (6 * v + 4 * (from[i - stride]! + from[i + stride]!) + from[i - before * stride]! + from[i + after * stride]!) / 16;
    });
  return pass(pass(data, 1, (i) => i % width, width), width, (i) => Math.floor(i / width), height);
}

/** Each pixel the mean of the `rows` around it in its column. */
function averaged(frame: Frame, rows: number): Frame {
  if (rows <= 1) return frame;
  const { width, height, data } = frame;
  const out = new Float64Array(data.length);
  const half = Math.floor(rows / 2);
  for (let x = 0; x < width; x++) {
    let [sum, n] = [0, 0];
    for (let y = -half; y < height; y++) {
      if (y + half < height) [sum, n] = [sum + data[(y + half) * width + x]!, n + 1];
      if (y - half > 0) [sum, n] = [sum - data[(y - half - 1) * width + x]!, n - 1];
      if (y >= 0) out[y * width + x] = sum / n;
    }
  }
  return { width, height, data: out };
}

/** The straight pieces, grown pixel by pixel from the strongest steps over neighbours that point the same way. */
function straightPieces(frame: Frame, rows: number): Piece[] {
  const { width, height } = frame;
  const data = smooth(averaged(frame, rows));
  const least = Math.max(12, MIN_PIECE * height, rows > 1 ? OVER_STREAK * rows : 0);
  const step = new Float32Array(width * height);
  const angle = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const [gx, gy] = [(data[i + 1]! - data[i - 1]!) / 2, (data[i + width]! - data[i - width]!) / 2];
      const size = Math.hypot(gx, gy);
      if (size < MIN_STEP || Math.abs(gy) > (MAX_SLOPE + SAME_WAY) * Math.abs(gx)) continue;
      step[i] = Math.sign(gx) * size; // the sign: the dark side is on the same hand all along an edge
      angle[i] = Math.atan(-gy / gx);
    }
  }
  // Only the ridge of each step, one pixel wide: else neighboring windows grow into one blot that lies on no line.
  const seeds: number[] = [];
  const ridge = new Uint8Array(width * height);
  step.forEach((v, i) => {
    if (v === 0 || Math.abs(v) < Math.abs(step[i - 1]!) || Math.abs(v) <= Math.abs(step[i + 1]!)) return;
    ridge[i] = 1;
    seeds.push(i);
  });
  seeds.sort((a, b) => Math.abs(step[b]!) - Math.abs(step[a]!));
  const used = new Uint8Array(width * height);
  const pieces: Piece[] = [];
  const around = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  for (const seed of seeds) {
    if (used[seed]) continue;
    used[seed] = 1;
    const own = [seed];
    let sum = angle[seed]!;
    for (let k = 0; k < own.length; k++) {
      for (const offset of around) {
        const j = own[k]! + offset;
        if (used[j] || !ridge[j] || step[j]! * step[seed]! <= 0 || Math.abs(angle[j]! - sum / own.length) > SAME_WAY) continue;
        used[j] = 1;
        own.push(j);
        sum += angle[j]!;
      }
    }
    const piece = own.length < least ? null : fitPiece(own, step, width);
    if (piece && piece.length >= least && Math.abs(piece.slope) <= MAX_SLOPE) pieces.push(piece);
  }
  return pieces.sort((a, b) => b.length - a.length);
}

/** The least-squares line through the pixels, the stronger steps counting more; null when they do not lie on one. */
function fitPiece(own: readonly number[], step: Float32Array, width: number): Piece | null {
  let [n, sx, sy, sxy, syy, sxx, top, bottom] = [0, 0, 0, 0, 0, 0, Infinity, 0];
  for (const i of own) {
    const [x, y, w] = [i % width, Math.floor(i / width), Math.abs(step[i]!)];
    n += w; sx += w * x; sy += w * y; sxy += w * x * y; syy += w * y * y; sxx += w * x * x;
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const [x0, y0] = [sx / n, sy / n];
  const [vxy, vyy, vxx] = [sxy / n - x0 * y0, syy / n - y0 * y0, sxx / n - x0 * x0];
  if (vyy <= 0) return null;
  const slope = vxy / vyy;
  return Math.sqrt(Math.max(0, vxx - slope * vxy)) > 1.5 ? null : { x0, y0, slope, top, bottom, length: bottom - top + 1 };
}

const slopeAt = (l: Lean, c: number): number => l.lean + l.converge * c;
/** Where a line of this lean through (x, y) crosses the middle row; `x` and `y` from the picture's middle. */
const crossing = (l: Lean, x: number, y: number): number => (x - l.lean * y) / (1 + l.converge * y);

/** How far a piece's slope may be off: a short one is known less well. */
const tolerance = (p: Piece): number => Math.max(0.008, 1.2 / p.length);

/**
 * How many leans shared by as many places could be expected if each place leaned its own way: the pairs that were tried, times
 * the chance that so many of the other places agree with one of them (a contrario, as line finders judge a line).
 */
function byChance(pieces: readonly Piece[], agree: ReadonlySet<Piece>, lean: Lean, { width, height }: Frame): number {
  if (pieces.length < 3) return Infinity;
  const places: Piece[][] = [];
  let last = -Infinity;
  for (const { p, c } of pieces.map((p) => ({ p, c: crossing(lean, p.x0 - width / 2, p.y0 - height / 2) })).sort((a, b) => a.c - b.c)) {
    if (c - last > PLACE * width) [last] = [c, places.push([])];
    places.at(-1)!.push(p);
  }
  const slopes = pieces.map((p) => p.slope).sort((a, b) => a - b);
  const spread = Math.min(0.7, Math.max(0.15, 1.25 * (slopes[Math.floor(0.9 * (slopes.length - 1))]! - slopes[Math.floor(0.1 * (slopes.length - 1))]!)));
  const long = (all: readonly Piece[]): number => all.reduce((n, p) => n + p.length, 0);
  const n = places.length;
  const k = places.filter((all) => long(all.filter((p) => agree.has(p))) > long(all) / 2).length;
  const chance = places.reduce((sum, all) => sum + Math.min(1, (2 * tolerance(all.reduce((a, p) => (p.length > a.length ? p : a)))) / spread), 0) / n;
  let [tail, term] = [0, (1 - chance) ** (n - 2)];
  if (chance >= 1 || n < 3) return Infinity;
  for (let i = 0; i <= n - 2; i++) {
    if (i >= k - 2) tail += term;
    term *= ((n - 2 - i) / (i + 1)) * (chance / (1 - chance));
  }
  return ((n * (n - 1)) / 2) * tail;
}

/** The lean most of the pieces share, by their length, and those that do; positions from the picture's middle. */
function sharedLean(pieces: readonly Piece[], { width, height }: Frame): { lean: Lean; agree: Piece[] } {
  const at = (p: Piece): [number, number] => [p.x0 - width / 2, p.y0 - height / 2];
  const agrees = (l: Lean, p: Piece): boolean => Math.abs(p.slope - slopeAt(l, crossing(l, ...at(p)))) <= tolerance(p);
  // Steeper than this and two walls would cross inside the picture.
  const possible = (l: Lean): boolean => Math.abs(l.converge) * height <= 1.4 && Math.abs(l.lean) <= 0.4;
  const best = { lean: { lean: 0, converge: 0 }, score: -1 };
  const consider = (l: Lean): void => {
    if (!possible(l)) return;
    const score = pieces.reduce((n, p) => n + (agrees(l, p) ? p.length : 0), 0);
    if (score > best.score) Object.assign(best, { lean: l, score });
  };
  consider({ lean: 0, converge: 0 });
  const longest = pieces.slice(0, 60);
  longest.forEach((p, i) => {
    consider({ lean: p.slope, converge: 0 });
    const pc = at(p)[0] - p.slope * at(p)[1];
    for (const q of longest.slice(i + 1)) {
      const qc = at(q)[0] - q.slope * at(q)[1];
      if (Math.abs(pc - qc) < 0.1 * width) continue;
      const converge = (p.slope - q.slope) / (pc - qc);
      consider({ lean: p.slope - converge * pc, converge });
    }
  });
  let lean = best.lean;
  for (let round = 0; round < 3; round++) {
    const on = pieces.filter((p) => agrees(lean, p)).map((p) => ({ c: crossing(lean, ...at(p)), slope: p.slope, w: p.length ** 2 }));
    const n = on.reduce((s, p) => s + p.w, 0);
    const [c, m] = [on.reduce((s, p) => s + p.w * p.c, 0) / n, on.reduce((s, p) => s + p.w * p.slope, 0) / n];
    const spread = on.reduce((s, p) => s + p.w * (p.c - c) ** 2, 0);
    const converge = spread > n * (0.02 * width) ** 2 ? on.reduce((s, p) => s + p.w * (p.c - c) * (p.slope - m), 0) / spread : lean.converge;
    const next = { lean: m - converge * c, converge };
    if (!(n > 0) || !possible(next)) break;
    lean = next;
  }
  return { lean, agree: pieces.filter((p) => agrees(lean, p)) };
}

/** The agreeing pieces that lie on one line joined: a wall between its floors, or a column of windows. */
function joined(agree: readonly Piece[], lean: Lean, { width, height }: Frame): Edge[] {
  const placed = agree.map((p) => ({ p, c: crossing(lean, p.x0 - width / 2, p.y0 - height / 2) })).sort((a, b) => a.c - b.c);
  const groups: Array<typeof placed> = [];
  for (const one of placed) {
    const last = groups.at(-1);
    if (last && one.c - last[0]!.c <= 3) last.push(one);
    else groups.push([one]);
  }
  return groups.map((group) => {
    const rows = new Uint8Array(height);
    for (const { p } of group) rows.fill(1, p.top, p.bottom + 1);
    const n = group.reduce((s, { p }) => s + p.length, 0);
    const c = group.reduce((s, g) => s + g.c * g.p.length, 0) / n;
    const pieces = group.map((g) => g.p);
    return { c, slope: slopeAt(lean, c), top: Math.min(...pieces.map((p) => p.top)), bottom: Math.max(...pieces.map((p) => p.bottom)), covered: rows.reduce((s, r) => s + r, 0) / height, pieces };
  });
}

/** Two edges far apart that show the lean the picture's verticals share, the longest and widest apart first; or why there are none. */
export function leaningVerticals(frame: Frame): Found {
  let miss: Found | null = null;
  let perhaps: (Found & { chance: number }) | null = null;
  for (const rows of AVERAGED) {
    const found = search(frame, rows);
    if (found.missed?.why === "straight" || found.verticals?.uncertain === false) return { verticals: found.verticals, missed: found.missed };
    if (found.verticals) {
      if (!perhaps || found.chance < perhaps.chance) perhaps = found;
      continue;
    }
    if (!miss || found.missed!.agree > miss.missed!.agree) miss = found;
  }
  return perhaps ? { verticals: perhaps.verticals, missed: null } : (miss as Found);
}

/** One try; `chance`: byChance of the lines it gives. */
function search(frame: Frame, averagedRows: number): Found & { chance: number } {
  const { width, height } = frame;
  const pieces = straightPieces(frame, averagedRows);
  const none = (why: NoVerticals["why"], agree = 0, edges: readonly Edge[] = []) => ({
    verticals: null,
    chance: Infinity,
    missed: { why, pieces: pieces.length, agree, edges: edges.length, longest: Math.round(100 * Math.max(0, ...edges.map((e) => e.covered))) / 100 },
  });
  if (pieces.length === 0) return none("no_lines");
  const { lean, agree } = sharedLean(pieces, frame);
  const edges = joined(agree, lean, frame);
  const share = agree.reduce((n, p) => n + p.length, 0) / pieces.reduce((n, p) => n + p.length, 0);

  const guides = edges.filter((e) => e.covered >= MIN_GUIDE);
  let best: { a: Edge; b: Edge; score: number } | null = null;
  guides.forEach((a, i) => {
    for (const b of guides.slice(i + 1)) {
      const apart = (b.c - a.c) / width;
      const score = apart * Math.min(a.covered, b.covered);
      if (apart >= MIN_APART && (!best || score > best.score)) best = { a, b, score };
    }
  });
  if (!best) return none(guides.length > 0 ? "one_side" : "no_lines", agree.length, edges);
  const { a, b } = best as { a: Edge; b: Edge };
  const clean = share >= CLEAN.share && Math.min(a.covered, b.covered) >= CLEAN.covered;
  const chance = clean ? 0 : Math.min(...LONGER_THAN.map((l) => byChance(pieces.filter((p) => p.length >= l * height), new Set(agree), lean, frame)));
  const [plumb, uncertain] = [Math.max(Math.abs(a.slope), Math.abs(b.slope)) < PLUMB, chance > BY_CHANCE];
  if (chance > PERHAPS || (plumb && uncertain)) return none("no_shared_lean", agree.length, edges);
  if (plumb) return none("straight", agree.length, edges);
  const line = (e: Edge): Line => {
    const x = (row: number): number => Math.min(1, Math.max(0, (width / 2 + e.c + e.slope * (row - height / 2) + 0.5) / width));
    return { x1: x(e.top), y1: (e.top + 0.5) / height, x2: x(e.bottom), y2: (e.bottom + 0.5) / height };
  };
  const confidence = Math.round(100 * Math.min(1, share)) / 100;
  return { verticals: { lines: [line(a), line(b)], confidence, uncertain }, missed: null, chance };
}
