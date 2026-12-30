// The straight pieces of edges near the vertical in a preview: what leaning-lines.ts finds buildings in (issue #364). Pure
// functions of the luma; the limits are [inference], from drawn pictures.

export type Frame = { width: number; height: number; data: Float64Array };
/** A straight piece of an edge: x = x0 + slope * (y - y0) from row `top` to `bottom`. */
export type Piece = { x0: number; y0: number; slope: number; top: number; bottom: number; length: number };
/** The pieces seen in one frame, its rows averaged over `rows`. */
export type Reading = { width: number; height: number; rows: number; pieces: Piece[] };

/** Levels per pixel a wall must differ by from what is beside it: haze is weak, noise weaker still. */
const MIN_STEP = 3;
/** Slope (sideways per down) up to which a line is near the vertical: 31 degrees. */
const MAX_SLOPE = 0.6;
/** How far a pixel's own direction may be from its piece's, in radians: single pixels are rough. */
const SAME_WAY = 0.3;
const MIN_PIECE = 0.04;
/**
 * Rows averaged before the search. Slats, blinds and small windows can have steps stronger than the walls' own and ten times
 * as many; averaged down the picture they cancel, and an edge near the vertical stays [handle: docs\reports\phase11\
 * CROP-UPRIGHT-363.md "The test session"].
 */
const AVERAGED = [1, 15, 31] as const;
/** Averaging draws noise out into streaks about as long as itself: a piece must be longer than that by this factor. */
const OVER_STREAK = 2.5;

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

/** The frame read once as it is and once for each averaging. */
export const readings = (frame: Frame): Reading[] => AVERAGED.map((rows) => ({ width: frame.width, height: frame.height, rows, pieces: straightPieces(frame, rows) }));
