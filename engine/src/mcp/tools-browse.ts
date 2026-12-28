// lr_browse_files (GitHub issue #405): the photos of a card or folder that is not in Lightroom yet, as numbered contact
// sheets or one large picture, so that only the chosen ones are imported (lr_import_photos `files`). It reads the disk and
// nothing else: no Lightroom, no bridge, nothing written. A raw shows the JPEG its camera put in it, labelled as such, and
// for choosing only [stated: Jim, 2026-12-28, the parity plan's decision on #405]. With `group`, frames next to each other
// that were taken within a few seconds and look alike are one cell (the measures of lr_find_duplicates), and frames of
// different exposures are kept together, as a bracket is worth nothing with one frame left. A call ends at a full sheet or
// after the call budget and says where to go on; a group is never cut in two unless it alone fills the call.

import { stat } from "node:fs/promises";
import path from "node:path";
import {
  CALL_BUDGET_MS,
  PHOTO_EXTENSIONS,
  captureSeconds,
  chosenFiles,
  expandHome,
  isJpeg,
  listForImport,
  readCaptureDate,
  readExposure,
  relativeName,
  sidecarsOf,
  type CaptureDate,
  type Exposure,
  type ImportListing,
} from "../library/index.js";
import { dHash, evenedSharpness, hashDistance, measureImage, type RegionBox } from "../metrics/index.js";
import { MAX_SHEET_CELLS, cameraPicture, contactSheet, type CameraPicture } from "../preview/index.js";
import { callCancelled } from "./call-context.js";
import { ToolError } from "./errors.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import { DEFAULT_MAX_DISTANCE, DEFAULT_WINDOW_SECONDS, HEAVY_CLIPPING_PCT } from "./tools-duplicates.js";
import type { Budget } from "./tools-files.js";
import { MAX_LONG_EDGE, MIN_LONG_EDGE, PREVIEW_QUALITY, ms, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

const TOOL = "lr_browse_files";
/** Files read side by side: a card reader and sharp both gain from a few [inference: the figure]. */
const AT_ONCE = 4;
/** Stops between the darkest and brightest frame of a group from which it may be a bracket [inference: brackets step by a third of a stop or more, over a stop or more in all]. */
const BRACKET_STOPS = 1;
/** Under this lead the sharpest frame is no clear winner, as in lr_find_duplicates. */
const CLOSE = 1.1;

export const CAMERA_NOTE =
  "Raw files show the JPEG the camera made (`camera_jpeg`), with the camera's own look, not Lightroom's: use these pictures to choose photos only, never to judge or plan an edit.";

export type BrowseArgs = { source: string; files?: string[] | undefined; recursive?: boolean | undefined; group?: boolean | undefined; after?: string | undefined; region?: RegionBox | undefined };

type Frame = { i: number; file: string; picture: Omit<CameraPicture, "exif">; date: CaptureDate | null; exposure: Exposure | null; hash: bigint; sharp: number; clipped: number };
type Failed = { i: number; file: string; message: string };

const taken = (d: CaptureDate | null): string | null => (d ? `${d.yyyy}-${d.mm}-${d.dd} ${d.time}` : null);
const isFailed = (f: Frame | Failed): f is Failed => "message" in f;

async function read(file: string, i: number, group: boolean): Promise<Frame | Failed> {
  try {
    // `exif` can be the whole file: it is read here and not kept with the frame (Greptile, PR #455).
    const { exif, ...picture } = await cameraPicture(file, { longEdge: MIN_LONG_EDGE, quality: PREVIEW_QUALITY });
    const seen = { i, file, picture, date: readCaptureDate(exif), exposure: readExposure(exif) };
    if (!group) return { ...seen, hash: 0n, sharp: 0, clipped: 0 };
    const m = await measureImage(picture.jpeg);
    return { ...seen, hash: await dHash(picture.jpeg), sharp: evenedSharpness(m), clipped: m.clip_high_tone_pct + m.clip_low_pct };
  } catch (err) {
    return { i, file, message: (err as Error).message };
  }
}

/** Within the time of the group's last frame, and alike with every one of it, so that a pan does not drift into one group. */
function joins(group: readonly Frame[], f: Frame): boolean {
  const last = group.at(-1);
  if (!last?.date || !f.date) return false;
  return Math.abs(captureSeconds(f.date) - captureSeconds(last.date)) <= DEFAULT_WINDOW_SECONDS && group.every((g) => hashDistance(g.hash, f.hash) <= DEFAULT_MAX_DISTANCE);
}

type Judged = { shown: Frame; keep: Frame[]; about: Record<string, unknown> };
/** Which frame of a group stands for it, and which to import. */
function judge(group: readonly Frame[]): Judged {
  const [first] = group as [Frame];
  if (group.length === 1) return { shown: first, keep: [first], about: {} };
  const evs = group.flatMap((f) => (f.exposure ? [f.exposure.ev] : []));
  if (evs.length > 1 && Math.max(...evs) - Math.min(...evs) >= BRACKET_STOPS) {
    return { shown: first, keep: [...group], about: { different_exposures: true } };
  }
  const least = Math.min(...group.map((f) => f.clipped));
  const heavy = (f: Frame): number => (f.clipped > least + HEAVY_CLIPPING_PCT ? 1 : 0);
  const ranked = [...group].sort((a, b) => heavy(a) - heavy(b) || b.sharp - a.sharp || a.clipped - b.clipped || a.i - b.i);
  const [best, second] = ranked as [Frame, Frame];
  return { shown: best, keep: [best], about: { sharpest: heavy(second) === heavy(best) && best.sharp < second.sharp * CLOSE ? "close" : "clear" } };
}

/** The files from `start` on, as cells: until the sheet is full, the time is up or the client cancels. `next`: where to go on. */
async function collect(files: readonly string[], start: number, group: boolean, budget: Budget) {
  const began = budget.now();
  const cells: Frame[][] = [];
  const failed: Failed[] = [];
  let next = start;
  let stopped: "full" | "time" | "cancelled" | null = null;
  while (next < files.length && stopped === null) {
    const batch = await Promise.all(files.slice(next, next + AT_ONCE).map((f, k) => read(f, next + k, group)));
    for (const f of batch) {
      const last = cells.at(-1);
      if (isFailed(f)) failed.push(f);
      else if (group && last && joins(last, f)) last.push(f);
      else if (cells.length === MAX_SHEET_CELLS) {
        stopped = "full";
        break;
      } else cells.push([f]);
      next = f.i + 1;
    }
    if (stopped === null && next < files.length) stopped = callCancelled() ? "cancelled" : budget.now() - began > budget.ms ? "time" : null;
  }
  // The last group may go on in the files not read yet: it is left for the next call.
  if (group && (stopped === "time" || stopped === "cancelled") && cells.length > 1) next = cells.pop()![0]!.i;
  return { cells, failed: failed.filter((f) => f.i < next), next, stopped };
}

async function sheetOf(source: string, listing: ImportListing, args: BrowseArgs, budget: Budget): Promise<ToolOutput> {
  const started = performance.now();
  const { files, jpegsOf } = listing;
  const name = (f: string) => relativeName(source, f);
  const at = args.after === undefined ? -1 : files.indexOf(chosenFiles(listing, source, [args.after]).files[0]!);
  const group = args.group === true;
  const { cells, failed, next, stopped } = await collect(files, at + 1, group, budget);
  const judged = cells.map(judge);
  const label = (n: number, count: number) => (count > 1 ? `${n}  X${count}` : `${n}`);
  const sheet = cells.length > 0 ? await contactSheet(judged.map((j, i) => ({ image: j.shown.picture.jpeg, label: label(i + 1, cells[i]!.length) })), { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY }) : null;
  const rows = await Promise.all(
    judged.map(async ({ shown, about }, i) => {
      const beside = [...(jpegsOf.get(shown.file) ?? []), ...(await sidecarsOf(shown.file).catch(() => []))].map((f) => path.basename(f));
      return {
        n: i + 1,
        file: name(shown.file),
        source: shown.picture.source,
        captured: taken(shown.date),
        ...(beside.length > 0 ? { beside } : {}),
        ...(cells[i]!.length > 1 ? { frames: cells[i]!.map((f) => name(f.file)), ...about } : {}),
      };
    }),
  );
  const left = files.length - next;
  const why = { full: "The sheet is full", time: "Time is up for this call", cancelled: "The call was cancelled" };
  const counts = { photos: files.length, shown: cells.length, looked_at: next - at - 1, failed: failed.length, not_yet: left };
  const json = {
    ok: true,
    source,
    ...(sheet ? { sheet: { width: sheet.width, height: sheet.height, cols: sheet.cols, rows: sheet.rows } } : {}),
    cells: rows,
    ...(group ? { suggested: judged.flatMap((j) => j.keep.map((f) => name(f.file))) } : {}),
    failed: failed.map((f) => ({ file: name(f.file), message: f.message })),
    counts,
    ...(left > 0 && stopped ? { after: name(files[next - 1]!), next: `${why[stopped]}: call again with after = this \`after\` and the same other arguments (${left} photos left).` } : {}),
    note: CAMERA_NOTE,
    timings: { total_ms: ms(started) },
  };
  return { json, ...(sheet ? { image: sheet.jpeg } : {}), log: { counts, stopped, total_ms: json.timings.total_ms } };
}

async function onePicture(file: string, shownAs: string, region: RegionBox | undefined): Promise<ToolOutput> {
  let p: CameraPicture;
  try {
    p = await cameraPicture(file, { longEdge: MAX_LONG_EDGE, quality: PREVIEW_QUALITY, region });
  } catch (err) {
    throw new ToolError("NOT_READABLE", `${shownAs} cannot be shown: ${(err as Error).message}. It can still be imported.`, false);
  }
  const exposure = readExposure(p.exif);
  const json = {
    ok: true,
    file: shownAs,
    source: p.source,
    width: p.width,
    height: p.height,
    camera_picture: p.full,
    ...(region ? { region } : {}),
    scale: p.scale,
    captured: taken(readCaptureDate(p.exif)),
    ...(exposure ? { exposure } : {}),
    note: CAMERA_NOTE,
  };
  return { json, image: p.jpeg, log: { source: p.source, width: p.width, height: p.height } };
}

export function browseFiles(ctx: ToolContext, args: BrowseArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, TOOL, args, { usesBridge: false }, async () => {
    const source = path.normalize(expandHome(args.source));
    // The engine sends nothing over the network (PRD NFR-4), and a share's name can make Windows sign in to it.
    if (/^[\\/]{2}/.test(args.source)) throw new ToolError("BAD_ARGUMENTS", "source must be on this computer, not a network path.", false);
    const alone = await stat(source).then((s) => s.isFile()).catch((err: Error) => {
      throw new ToolError("NOT_FOUND", `Cannot read ${source}: ${err.message}`, false);
    });
    if (alone) {
      if (!PHOTO_EXTENSIONS.has(path.extname(source).toLowerCase())) throw new ToolError("BAD_ARGUMENTS", `${path.basename(source)} is not a photo file.`, false);
      return onePicture(source, path.basename(source), args.region);
    }
    const all = await listForImport(source, args.recursive ?? true, false);
    // A JPEG beside a raw can be looked at by name, though it is no cell of its own.
    const single = args.files?.length === 1 ? args.files[0]! : null;
    const jpeg = single !== null && isJpeg(single) ? [...all.jpegsOf.values()].flat().find((j) => j === path.resolve(source, single)) : undefined;
    const listing = jpeg !== undefined ? { files: [jpeg], jpegsOf: new Map() } : args.files !== undefined ? chosenFiles(all, source, args.files) : all;
    if (single !== null) return onePicture(listing.files[0]!, relativeName(source, listing.files[0]!), args.region);
    if (args.region) throw new ToolError("BAD_ARGUMENTS", "region needs one photo: give its name alone in files.", false);
    return sheetOf(source, listing, args, budget);
  });
}
