// The exposure brackets of lr_find_duplicates (GitHub issue #336): frames of one scene at different exposures, with the HDR
// merges Lightroom made of them. The exposure settings decide and the picture is only a check (metrics\tone-order.ts).
//
// Two frames can be of one bracket when their exposure differs and either the camera noted another exposure bias for each, or
// only the shutter speed differs, by a stop or more. A Nikon Z8 noted -3, 0 and +3 in every bracketed frame, in manual mode too, while
// frames that auto exposure or auto ISO moved all had bias 0 [handle: docs\reports\phase11\BRACKETS-PRESETS.md "Measured
// before the run"]. Other makes are [unverified]; the shutter rule is
// for them and for brackets set by hand, and leaves out what auto ISO does: 1.7 EV within 2 s in one burst [handle: the same].

import path from "node:path";
import { toneAgreement } from "../metrics/index.js";

/** As Lightroom gives them: seconds, f-number, ISO, EV; a part it has not got is left out. */
export type Exposure = { shutter_speed?: number | undefined; aperture?: number | undefined; iso?: number | undefined; bias?: number | undefined };

/** What a photo's result shows; `sharpness_evened` ranks; `clipped_pct` = blown tone (2+ channels) plus crushed blacks. */
type Shown = { uuid: string; filename: string | null; copy_name?: string; capture_time: string | null; sharpness: number; sharpness_evened: number; clipped_pct: number; width: number; height: number; stale_possible: boolean };
/** `file`: the original's path, the same for a photo and its virtual copies; the uuid when Lightroom gave none. */
export type Sample = {
  seconds: number;
  hash: bigint;
  cells: Uint8Array;
  /** None for a photo without one, or from an older plugin. */
  exposure?: Exposure | undefined;
  file: string;
  shown: Shown;
};

/** From the end of one frame to the start of the next. Within the brackets measured it was up to 7.2 s, between two of them 11 s or more. */
export const BRACKET_GAP_SECONDS = 10;
const MIN_BIAS_STEP = 0.25;
const MIN_LIGHT_STEP = 0.25;
/** Without a noted bias [inference: the figure; auto exposure moves a burst by less]. */
const UNMARKED_LIGHT_STEP = 0.9;
/** Of tone-order.ts's figures: 0.90 or more within a bracket. */
const MIN_AGREEMENT = 0.87;
/** Fewer comparable pairs than this, of 480, tell nothing (54 was the least measured). */
const MIN_PAIRS = 24;
/** A merge has the capture time of one of its frames; this only keeps a file number used again apart [inference: the figure]. */
const MERGE_SECONDS = 600;

/** How much light the frame let in, in EV; higher is brighter. Null when a part is missing. */
export function lightOf(e: Exposure | undefined): number | null {
  if (!e?.shutter_speed || !e.aperture || !e.iso) return null;
  return Math.log2((e.shutter_speed * e.iso) / 100 / e.aperture ** 2);
}

/** One file: the photo and its virtual copies. */
type Frame = { file: string; seconds: number; light: number; exposure: Exposure; samples: Sample[] };
export type Bracket = { frames: Frame[]; merges: Sample[]; unmarked: boolean; unclear: boolean };

/** The best of any two copies: one may be cropped or edited apart. */
function sameScene(a: Frame, b: Frame): "yes" | "no" | "unclear" {
  const seen = a.samples.flatMap((x) => b.samples.map((y) => toneAgreement(x.cells, y.cells)));
  const told = seen.filter((s) => s.pairs >= MIN_PAIRS);
  if (told.length === 0) return "unclear";
  return told.some((s) => s.share >= MIN_AGREEMENT) ? "yes" : "no";
}

function related(a: Frame, b: Frame): { unmarked: boolean; unclear: boolean } | null {
  const apart = Math.abs(a.light - b.light);
  const marked = a.exposure.bias !== undefined && b.exposure.bias !== undefined && Math.abs(a.exposure.bias - b.exposure.bias) >= MIN_BIAS_STEP;
  if (apart < (marked ? MIN_LIGHT_STEP : UNMARKED_LIGHT_STEP)) return null;
  if (!marked && (a.exposure.iso !== b.exposure.iso || a.exposure.aperture !== b.exposure.aperture)) return null;
  const scene = sameScene(a, b);
  // With neither a noted bias nor a picture that tells, nothing says it is a bracket.
  if (scene === "no" || (scene === "unclear" && !marked)) return null;
  return { unmarked: !marked, unclear: scene === "unclear" };
}

/** "x-HDR.dng", "x-HDR-2.dng", "x-HDR-Edit.tif" → "x", as Lightroom's Photo Merge names them; not "-HDR-Pano", which joins several brackets. */
export function mergeSource(filename: string | null): string | null {
  return /^(.+)-HDR(?:-\d+)?(?:-Edit(?:-\d+)?)?\.[^.]+$/i.exec(filename ?? "")?.[1]?.toLowerCase() ?? null;
}
const stem = (filename: string | null): string | null => filename?.replace(/\.[^.]+$/, "").toLowerCase() ?? null;

const folder = (s: { file: string }): string => path.win32.dirname(s.file).toLowerCase();

/** The bracket or single frame a merge was made of; none when frames in more than one place could be it. */
function homeOf(m: Sample, open: readonly Bracket[]): Bracket | undefined {
  const isSource = (f: Frame): boolean => Math.abs(f.seconds - m.seconds) <= MERGE_SECONDS && f.samples.some((s) => stem(s.shown.filename) === mergeSource(m.shown.filename));
  const named = open.flatMap((b) => b.frames.filter(isSource).map((f) => ({ b, folder: folder(f) })));
  const beside = named.filter((n) => n.folder === folder(m));
  const fit = beside.length > 0 ? beside : named;
  // Two in one folder are one shot, a raw and its JPEG; a name in two folders is two shots (Greptile, PR #344).
  if (fit.length > 0) return new Set(fit.map((n) => n.folder)).size === 1 ? fit[0]!.b : undefined;
  // The frame it is named after may not be among the photos: then the one bracket with a frame of its very capture time.
  const timed = open.filter((b) => b.frames.length > 1 && b.frames.some((f) => Math.abs(f.seconds - m.seconds) < 1));
  return timed.length === 1 ? timed[0] : undefined;
}

/**
 * The brackets among the samples and the samples left. In capture order, each file joins the latest bracket in which it is
 * related to EVERY frame and follows the last one within the gap; an exposure that comes again thus starts the next bracket.
 */
export function findBrackets(samples: readonly Sample[], window: number): { brackets: Bracket[]; rest: Sample[] } {
  const merges = samples.filter((s) => mergeSource(s.shown.filename) !== null);
  const files = new Map<string, Sample[]>();
  for (const s of samples) if (!merges.includes(s)) files.set(s.file, [...(files.get(s.file) ?? []), s]);
  const frames = [...files].flatMap(([file, of]): Frame[] => {
    const [first] = of as [Sample];
    const light = lightOf(first.exposure);
    return light === null ? [] : [{ file, seconds: first.seconds, light, exposure: first.exposure!, samples: of }];
  });
  frames.sort((a, b) => a.seconds - b.seconds || (a.file < b.file ? -1 : 1));
  const open: Bracket[] = [];
  for (const f of frames) {
    let joined = false;
    for (const b of [...open].reverse()) {
      const last = b.frames.at(-1)!;
      if (f.seconds - last.seconds > Math.max(BRACKET_GAP_SECONDS, window) + last.exposure.shutter_speed!) continue;
      const links = b.frames.map((m) => related(m, f));
      if (links.includes(null)) continue;
      b.frames.push(f);
      b.unmarked ||= links.some((l) => l!.unmarked);
      b.unclear ||= links.some((l) => l!.unclear);
      joined = true;
      break;
    }
    if (!joined) open.push({ frames: [f], merges: [], unmarked: false, unclear: false });
  }
  for (const m of merges) homeOf(m, open)?.merges.push(m);
  const brackets = open.filter((b) => b.frames.length > 1 || b.merges.length > 0);
  const used = new Set(brackets.flatMap((b) => [...b.frames.flatMap((f) => f.samples), ...b.merges]));
  return { brackets, rest: samples.filter((s) => !used.has(s)) };
}

/** Lightroom gives 1/10 s as 0.10000000657709. */
export const shownExposure = (e: Exposure): Exposure => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v === undefined ? v : Number(v.toPrecision(4))]));
const round = (n: number): number => Math.round(n * 100) / 100;
const named = (s: Sample) => ({ uuid: s.shown.uuid, filename: s.shown.filename, ...(s.shown.copy_name ? { copy_name: s.shown.copy_name } : {}), capture_time: s.shown.capture_time });

/** A bracket as the tool answers it: darkest frame first, no keeper. */
export function describeBracket(b: Bracket, complete: boolean): Record<string, unknown> {
  const darkest = Math.min(...b.frames.map((f) => f.light));
  const frames = [...b.frames].sort((x, y) => x.light - y.light);
  const reasons = [...(complete ? [] : ["incomplete"]), ...(b.unmarked ? ["no_bracket_bias"] : []), ...(b.unclear ? ["picture_unclear"] : [])];
  return {
    frames: frames.flatMap((f) => f.samples.map((s) => ({ ...named(s), ev: round(f.light - darkest), ...shownExposure(f.exposure), clipped_pct: s.shown.clipped_pct }))),
    merges: b.merges.map(named),
    needs_review: reasons.length > 0,
    review_reasons: reasons,
  };
}
