// Masks on a photo with a lens correction (the brush fault of Jim's free test, docs\reports\phase11\RESET-BRUSH.md): Lightroom
// keeps mask geometry as the photo is before that correction, so a mask written where the preview shows a thing lands beside
// it. Nothing Lightroom gives a plugin says by how much (params\lens-warp.ts), so the first drawn mask on such a photo
// measures it: small brush dabs at known places, "AVG <id> lens check", one render, and the table before them written back,
// "… lens check removed"; the shifts are fitted and every later mask of that photo is placed with them. The result is kept
// for as long as the photo's lens, Transform and crop settings stay as they are, and until the engine stops. The same
// places are turned back for lr_list_masks; before a measurement, or after a restart, it reports them uncorrected.
// Where the dabs do not show well enough, or the shifts do not follow a lens, nothing is corrected and a warning says so.
// An Abort while the dabs are in the photo refuses their removal too, and then reverts the whole edit (io.ts checkAbort).

import { dabPlaces, greyAt } from "../metrics/index.js";
import { applyOp, cropKeys, readTable, summarize, tableInfo, fitWarp, lensBends, lensState, toPhoto, transformOn, type Correction, type CropFrame, type LensWarp, type MaskOp, type Pair, type SdkSettings } from "../params/index.js";
import { aspectOf } from "./crop.js";
import { failed, readSdk, render, writeTable } from "./io.js";
import type { Rendered, Session, SessionContext, Target } from "./types.js";

type Point = { x: number; y: number };
type Known = { state: string; warp: LensWarp | null };
/** What each photo's measurement gave, by uuid: its warp, or null when it could not be used. */
const known = new Map<string, Known>();

/** The dabs: six across, four down, near enough to the edges for the model to reach them. */
const ACROSS = [0.06, 0.236, 0.412, 0.588, 0.764, 0.94];
const DOWN = [0.07, 0.357, 0.643, 0.93];
const DABS: readonly Point[] = DOWN.flatMap((y) => ACROSS.map((x) => ({ x, y })));
const RADIUS = 0.015;
/** How far from its place a dab is looked for, in 0-1 of the long side: three times the largest shift seen, and its own size. */
const WINDOW = 0.06;
/** Brighter places are darkened, darker ones brightened, so that each dab shows. */
const MID_GREY = 100;
const STRENGTH = 4;
/** Fewer dabs than this, or one this far off the fitted lens (0-1 of the long side), and nothing is corrected [inference: the figures]. */
const LEAST_DABS = 10;
const WORST = 0.003;

const stateOf = (sdk: SdkSettings): string => `${lensState(sdk)} ${JSON.stringify(cropKeys(sdk))}`;
const knownOf = (t: Target, sdk: SdkSettings): Known | null => {
  const k = known.get(t.uuid);
  return k && k.state === stateOf(sdk) ? k : null;
};

/** `frame` with the photo's lens correction, when it has one and it was measured. */
export function lensFrame(t: Target, sdk: SdkSettings, frame: CropFrame): CropFrame {
  const warp = lensBends(sdk) ? knownOf(t, sdk)?.warp : null;
  return warp ? { ...frame, lens: warp } : frame;
}

/** Whether `op` places something drawn: a brush stroke, a gradient's line or an oval, also as a part. */
function draws(op: MaskOp): boolean {
  if (op.op === "delete") return false;
  const g = [op.geometry, op.op === "edit" ? op.combine?.geometry : undefined];
  return g.some((x) => x !== undefined && [x.zero, x.full, x.left, x.top, x.right, x.bottom, x.strokes].some((v) => v !== undefined));
}

const NOT_PLACED = "This photo has a lens correction, which moves masks by up to about 2 % of the picture, and how far could not be measured";
const SEE = "Look at where the mask landed (lr_inspect_mask) and move it if it is off.";

type Job = { op: MaskOp; sdk: SdkSettings; before: Correction[]; frame: CropFrame; baseline: Rendered };
type Placed = { frame: CropFrame; warnings: string[]; historyNames: string[] };

/** The frame to place `op` through: with the photo's lens correction, measured now when it was not yet. */
export async function placeByLens(ctx: SessionContext, s: Session, t: Target, job: Job): Promise<Placed> {
  const as = (why: string | null, historyNames: string[] = []): Placed => ({ frame: job.frame, warnings: why === null ? [] : [`${NOT_PLACED}${why}. ${SEE}`], historyNames });
  if (ctx.deps.lensCheck === false || job.frame.lens || job.frame.refused || !draws(job.op) || !lensBends(job.sdk)) return as(null);
  if (transformOn(job.sdk).length > 0) return as(", because Upright or a Transform slider bends it too");
  const had = knownOf(t, job.sdk);
  if (had) return as(" (tried before on this photo)"); // one that worked is in the frame already
  const aspect = await aspectOf(ctx, s, t);
  if (aspect === null) return as(", because Lightroom did not give its size");
  const name = `AVG ${s.short} lens check`;
  const historyNames = [name, `${name} removed`];
  let pairs: Pair[] | null;
  try {
    pairs = await measure(ctx, s, t, job, name);
  } catch (err) {
    throw failed(ctx, s, "lens check before a mask", err);
  }
  if (!pairs) return as(null); // the masks changed in Lightroom: masks.ts maskPass reads them again and stops the pass
  const fit = pairs.length >= LEAST_DABS ? fitWarp(pairs, aspect) : null;
  const warp = fit && fit.kept >= LEAST_DABS && fit.worst <= WORST ? fit.warp : null;
  known.set(t.uuid, { state: stateOf(job.sdk), warp });
  return warp ? { frame: { ...job.frame, lens: warp }, warnings: [], historyNames } : as(` (${pairs.length} of ${DABS.length} test dabs could be read)`, historyNames);
}

/**
 * Where each dab that could be read was drawn and shows, both in 0-1 of the uncropped photo; null, with nothing
 * written, when the masks are no longer `before`. Afterwards only the dabs are taken out of the table as it is then, so a
 * mask the user changes meanwhile stays (Greptile, PR #502).
 */
async function measure(ctx: SessionContext, s: Session, t: Target, { sdk, before, frame, baseline }: Job, name: string): Promise<Pair[] | null> {
  if (tableInfo((await readSdk(ctx, s, t)).sdk).fingerprint !== tableInfo(sdk).fingerprint) return null;
  const places = DABS.filter((p) => inside(toPhoto(frame, p)));
  const grey = await greyAt(baseline.jpeg, places, RADIUS);
  let entries = before;
  for (const [up, exposure] of [[true, STRENGTH], [false, -STRENGTH]] as const) {
    const points = places.filter((_, i) => (grey[i] as number) < MID_GREY === up);
    if (points.length === 0) continue;
    entries = applyOp(entries, { op: "create", kind: "brush", name, geometry: { strokes: points.map((p) => ({ points: [p], radius: RADIUS, feather: 50 })) }, sliders: { "local.exposure": exposure } }, frame).entries;
  }
  let shown: Rendered;
  try {
    const written = await writeTable(ctx, s, t, entries, name, false);
    shown = await render(ctx, s, t, ctx.deps.map.fromSdk(written), { keep: false });
  } finally {
    const now = readTable((await readSdk(ctx, s, t)).sdk);
    const rest = now.filter((e) => summarize(e).name !== name);
    if (rest.length < now.length) await writeTable(ctx, s, t, rest, `${name} removed`, true, true);
  }
  const got = await dabPlaces(baseline.jpeg, shown.jpeg, places, WINDOW);
  return places.flatMap((p, i) => {
    const at = got[i];
    return at ? [{ drawn: toPhoto(frame, p), shown: toPhoto(frame, at) }] : [];
  });
}

const inside = (p: Point): boolean => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
