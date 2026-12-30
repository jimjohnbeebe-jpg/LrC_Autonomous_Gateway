// lr_segment_scenes (GitHub issue #401, first part): a shoot cut into scenes by its light, each with the photo to edit
// first, and one sheet with a row per scene. scenes.ts cuts, scene-pick.ts chooses; here the photos are read: the list with
// each one's exposure (photo-source.ts), then a small cached preview of each, never an export, so nothing is rendered for
// it; only a few photos of the sheet that have no preview, as one just edited, are (fillIn). A call stops at the call budget and the next one goes on (scene_id). What was read stays KEEP_MS after its last use,
// so cutting it again with other limits reads nothing. One shoot at a time, as lr_audit_catalog's audit. Nothing is written.

import { randomUUID } from "node:crypto";
import { BridgeError } from "../bridge/index.js";
import { CALL_BUDGET_MS } from "../library/index.js";
import { deliveredThumb, layoutOf, lightColor, sharpestParts } from "../metrics/index.js";
import { contactSheet } from "../preview/index.js";
import { callCancelled } from "./call-context.js";
import { ToolError } from "./errors.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import { PhotoList, type ListedPhoto, type SourceArgs } from "./photo-source.js";
import { driftOf, keysOf, oddOnes, rowOf, type Key } from "./scene-pick.js";
import { DEFAULT_GAP_MINUTES, sceneLight, splitScenes, type Frame, type Scene, type Sensitivity } from "./scenes.js";
import type { Budget } from "./tools-files.js";
import { NO_CACHED_PREVIEW } from "./tools-preview-fast.js";
import { MIN_LONG_EDGE, PREVIEW_QUALITY, ms, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

/** [inference: the figure; a wedding has a few thousand frames]. */
export const MAX_SCENE_PHOTOS = 5000;
export const DEFAULT_SHOWN = 50;
export const MAX_SHOWN = 200;
export const KEEP_MS = 4 * 3_600_000;
/** Rows and columns of one sheet: at IMAGE_MAX_EDGE a row is about 160 px high. */
export const ROWS = 12;
const COLS = 6;
const THUMB_EDGE = 320;
/**
 * Lightroom can take seconds to say that it has no preview. After this many in a row only some of the next photos are asked for, further
 * and further apart; where one has a preview, those before it are read back to the first without one, then all that follow
 * [inference: the figures].
 */
const THIN_OUT_AFTER = 8;
const FIRST_STRIDE = 10;
const WIDEST_STRIDE = 200;

export type ScenesArgs = SourceArgs & {
  scene_id?: string | undefined;
  gap_minutes?: number | undefined;
  sensitivity?: Sensitivity | undefined;
  one_scene?: boolean | undefined;
  page?: number | undefined;
  show?: number | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
};
type Seen = Frame & { thumb: Buffer | null; /** Renders for the sheet that failed. */ failed?: number };
type Kept = {
  id: string;
  until: number;
  catalog: string | undefined;
  list: PhotoList;
  /** Made when the list is complete. */
  frames: Seen[] | null;
  left_out: { videos: number; no_capture_time: number; no_uuid: number };
  looked: number;
  /** Photos in a row without a cached preview. */
  missed: number;
  /** Not 0: photos were left out just before `looked`, down to `floor`; `back`: the next one to read of those. */
  stride: number;
  floor: number;
  back: number | null;
  options: { gap_minutes: number; sensitivity: Sensitivity; one_scene: boolean };
  scenes: Scene[] | null;
  read_ms: number;
};

const kept = new WeakMap<ToolContext, Kept>();
const gone = (why: string): ToolError => new ToolError("SCENES_EXPIRED", `${why} Start again: call lr_segment_scenes without scene_id.`, true);

function keptFor(ctx: ToolContext, args: ScenesArgs, now: number): Kept {
  const open = ctx.deps.client.hello()?.catalog_path;
  if (args.scene_id === undefined) {
    const k: Kept = {
      id: randomUUID(), until: now + KEEP_MS, catalog: open, list: new PhotoList(ctx.deps.client, args, MAX_SCENE_PHOTOS, true), frames: null, looked: 0, missed: 0, stride: 0, floor: -1, back: null, scenes: null, read_ms: 0,
      left_out: { videos: 0, no_capture_time: 0, no_uuid: 0 }, options: { gap_minutes: args.gap_minutes ?? DEFAULT_GAP_MINUTES, sensitivity: args.sensitivity ?? "normal", one_scene: args.one_scene ?? false },
    };
    kept.set(ctx, k);
    return k;
  }
  const k = kept.get(ctx);
  if (!k || k.id !== args.scene_id || k.until <= now) throw gone("These scenes are no longer kept.");
  if (k.catalog !== undefined && open !== undefined && open !== k.catalog) throw gone("Another catalog is open in Lightroom now.");
  k.until = now + KEEP_MS;
  const options = {
    gap_minutes: args.gap_minutes ?? k.options.gap_minutes,
    sensitivity: args.sensitivity ?? k.options.sensitivity,
    // Asked for a cut, it is no longer one scene.
    one_scene: args.one_scene ?? (args.gap_minutes === undefined && args.sensitivity === undefined && k.options.one_scene),
  };
  if (options.gap_minutes !== k.options.gap_minutes || options.sensitivity !== k.options.sensitivity || options.one_scene !== k.options.one_scene) k.scenes = null;
  k.options = options;
  return k;
}

/** The scenes of `scene_id` as last cut, for lr_sync_scenes and lr_audit_exports; `one_scene`: all its photos as one. */
export function keptScenes(ctx: ToolContext, scene_id: string, one_scene = false): Scene[] {
  const k = keptFor(ctx, { scene_id }, performance.now());
  if (!done(k)) throw new ToolError("SCENES_NOT_READY", "This shoot is not read to the end yet: call lr_segment_scenes with this scene_id until `complete` is true.", true);
  return one_scene ? splitScenes(k.frames as Seen[], { ...k.options, one_scene }) : (k.scenes ??= splitScenes(k.frames as Seen[], k.options));
}

/** The photos that can be put in order; the others are counted. */
function framesOf(k: Kept): Seen[] {
  return k.list.photos.flatMap((p: ListedPhoto): Seen[] => {
    if (p.capture_seconds === undefined) throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not send the capture time and exposure of a list of photos. Restart Lightroom so it loads the current plugin.", false);
    const why = p.uuid === undefined ? "no_uuid" : p.video ? "videos" : p.capture_seconds === false ? "no_capture_time" : null;
    if (why) k.left_out[why]++;
    if (why || p.uuid === undefined || p.capture_seconds === false) return [];
    return [{
      uuid: p.uuid, filename: p.filename ?? null, ...(p.copy_name ? { copy_name: p.copy_name } : {}), file: p.path ?? p.uuid, seconds: p.capture_seconds, capture_time: p.capture_time ?? null,
      rating: p.rating ?? 0, flag: p.flag ?? 0, exposure: p.exposure || undefined, look: null, thumb: null,
    }];
  });
}

/** A small cached preview, measured. None is no failure: the exposure settings place the photo. */
async function look(ctx: ToolContext, f: Seen): Promise<void> {
  try {
    const p = await ctx.deps.previews.render({ longEdge: THUMB_EDGE, quality: PREVIEW_QUALITY, photoUuid: f.uuid, fast: true });
    if (p.metrics.luma_std === 0) return; // a blank one is no picture yet (tools-preview-fast.ts BLANK)
    f.look = { ...(await lightColor(p.jpeg)), sharpness: await sharpestParts(p.jpeg), layout: await layoutOf(p.jpeg), clipped: p.metrics.clip_high_tone_pct + p.metrics.clip_low_pct };
    f.thumb = p.jpeg;
  } catch (err) {
    if (!(err instanceof BridgeError) || !NO_CACHED_PREVIEW.has(err.code)) throw err;
  }
}

/** One command further. */
async function advance(ctx: ToolContext, k: Kept): Promise<void> {
  if (!k.list.complete) return k.list.next();
  k.frames ??= framesOf(k);
  const at = k.back ?? k.looked;
  const f = k.frames[at];
  if (!f) return;
  await look(ctx, f);
  if (k.back !== null) {
    k.back = f.look && at - 1 > k.floor ? at - 1 : null;
  } else if (f.look) {
    if (k.stride > 0 && at - 1 > k.floor) k.back = at - 1;
    [k.missed, k.stride, k.looked] = [0, 0, at + 1];
  } else {
    k.missed++;
    if (k.missed >= THIN_OUT_AFTER) [k.stride, k.floor] = [k.stride === 0 ? FIRST_STRIDE : Math.min(WIDEST_STRIDE, k.stride * 2), at];
    // The last photo is always asked for.
    k.looked = k.stride === 0 || at === k.frames.length - 1 ? at + 1 : Math.min(k.frames.length - 1, at + k.stride);
  }
}
const done = (k: Kept): boolean => k.frames !== null && k.looked >= k.frames.length && k.back === null;

const brief = (f: Frame) => ({ uuid: f.uuid, filename: f.filename, ...(f.copy_name ? { copy_name: f.copy_name } : {}) });
const round = (n: number): number => Math.round(n * 10) / 10;

function described(scene: Scene, n: number): Record<string, unknown> {
  const [first, last] = [scene.frames[0] as Frame, scene.frames.at(-1) as Frame];
  const [key, ...others] = keysOf(scene) as [Key, ...Key[]];
  const drift = driftOf(scene);
  const odd = drift ? [] : oddOnes(scene);
  return {
    scene: n, photos: scene.frames.length, from: first.capture_time, to: last.capture_time, minutes: round((last.seconds - first.seconds) / 60), starts_because: scene.starts,
    key_photo: { ...brief(key.frame), because: key.because, ...(key.group ? { stands_for: key.group } : {}) },
    ...(others.length > 0 ? { other_key_photos: others.map((o) => ({ ...brief(o.frame), stands_for: o.group })) } : {}),
    ...(drift ? { drift: { ev: drift.ev, first: brief(drift.first), last: brief(drift.last) } } : {}),
    ...(odd.length > 0 ? { unlike_the_rest: odd.length } : {}),
  };
}

/** Exact renders for photos of the sheet without a cached preview, as one just edited: a few, the key photos first, while the call has time. */
const MAX_RENDERED = 6;
async function fillIn(ctx: ToolContext, scenes: readonly Scene[], over: () => boolean): Promise<void> {
  const keys = scenes.flatMap((s) => keysOf(s).map((k) => k.frame as Seen));
  const wanted = new Set([...keys, ...scenes.flatMap((s) => rowOf(s, keysOf(s).map((k) => k.frame), COLS) as Seen[])].filter((f) => !f.thumb));
  // Those that failed before come last, so that photos without their original do not take every turn.
  for (const f of [...wanted].sort((a, b) => (a.failed ?? 0) - (b.failed ?? 0)).slice(0, MAX_RENDERED)) {
    if (over() || callCancelled()) return;
    // Only the picture: `look` stays empty, so that the cut does not change by it.
    f.thumb = await ctx.deps.previews.render({ longEdge: MIN_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: f.uuid }).then((p) => deliveredThumb(p.jpeg, THUMB_EDGE, PREVIEW_QUALITY)).catch(() => null);
    if (!f.thumb) f.failed = (f.failed ?? 0) + 1;
  }
}

async function sheetOf(scenes: readonly Scene[], from: number): Promise<Awaited<ReturnType<typeof contactSheet>> | null> {
  const cells = scenes.flatMap((scene, i) => {
    const keys = keysOf(scene).map((k) => k.frame);
    const mark = (f: Frame): string => (!keys.includes(f) ? "" : keys.length === 1 ? " KEY" : ` KEY ${keys.indexOf(f) + 1}`);
    const row = (rowOf(scene, keys, COLS) as Seen[]).map((f) => (f.thumb ? { image: f.thumb, label: `${from + i + 1}${mark(f)} ${scene.frames.indexOf(f) + 1}/${scene.frames.length}` } : null));
    return [...row, ...Array.from({ length: COLS - row.length }, () => null)];
  });
  return cells.some((c) => c) ? contactSheet(cells, { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY, cols: COLS }) : null;
}

/** One scene's photos, a page of them. */
function shown(scenes: readonly Scene[], args: ScenesArgs): Record<string, unknown> {
  const n = args.show as number;
  const scene = scenes[n - 1];
  if (!scene) throw new ToolError("INVALID_ARGUMENTS", `There is no scene ${n}: there are ${scenes.length}.`, false);
  const offset = args.offset ?? 0;
  const odd = new Map(driftOf(scene) ? [] : oddOnes(scene).map((o) => [o.frame.uuid, o.looks]));
  const photos = scene.frames.slice(offset, offset + (args.limit ?? DEFAULT_SHOWN)).map((f) => {
    const light = sceneLight(f.exposure);
    return { ...brief(f), capture_time: f.capture_time, ...(light !== null ? { light_ev: round(light) } : {}), ...(odd.has(f.uuid) ? { looks: odd.get(f.uuid) } : {}) };
  });
  return { ...described(scene, n), offset, has_more: offset + photos.length < scene.frames.length, list: photos };
}

function progress(k: Kept): Record<string, unknown> {
  const total = k.frames?.length ?? k.list.count;
  const [what, n] = k.frames ? ["looked at", k.looked] : ["listed", k.list.photos.length];
  return { photos: total, [k.frames ? "looked_at" : "listed"]: n, next: `Not finished: ${n} of ${total ?? "?"} photos ${what}. Call again with scene_id "${k.id}" until \`complete\` is true.` };
}

export function segmentScenes(ctx: ToolContext, args: ScenesArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_segment_scenes", args, async () => {
    await ctx.deps.ensureBridge();
    const work = async (): Promise<ToolOutput> => {
      const start = budget.now();
      const k = keptFor(ctx, args, start);
      const t0 = performance.now();
      // At least one command a call, however slow, so that calling again always gets further.
      while (!done(k) && !callCancelled()) {
        await advance(ctx, k);
        if (budget.now() - start > budget.ms) break;
      }
      k.read_ms += ms(t0);
      if (!done(k)) return { json: { ok: true, scene_id: k.id, complete: false, ...progress(k) }, log: { complete: false, looked: k.looked, read_ms: k.read_ms } };
      return finished(ctx, k, args, () => budget.now() - start > budget.ms);
    };
    return ctx.sessions ? ctx.sessions.whenIdle("lr_segment_scenes", work) : work();
  });
}

/** `missing`: photos of this sheet that could not be shown. */
const noPreviewNote = (missing: number): string =>
  `Lightroom gave no cached preview of these photos (after ${THIN_OUT_AFTER} in a row without one, only some of the next are asked for), so only their exposure settings placed them${missing > 0 ? `, and ${missing} of the sheet's cells are blank` : ""}. For a cut that looks at them: Library > Previews > Build Standard-Sized Previews, then start again without scene_id.`;

async function finished(ctx: ToolContext, k: Kept, args: ScenesArgs, over: () => boolean): Promise<ToolOutput> {
  const frames = k.frames as Seen[];
  if (frames.length === 0) throw new ToolError("NO_PHOTOS", `None of the ${k.list.count ?? 0} photos can be placed in time (left out: ${JSON.stringify(k.left_out)}).`, false);
  const scenes = (k.scenes ??= splitScenes(frames, k.options));
  const left = Object.fromEntries(Object.entries(k.left_out).filter(([, n]) => n > 0));
  const blind = frames.filter((f) => !f.look).length;
  const head = {
    ok: true, scene_id: k.id, complete: true, photos: frames.length, scenes: scenes.length, options: k.options,
    ...(Object.keys(left).length > 0 ? { left_out: left } : {}),
    ...(blind > 0 ? { no_preview: blind, no_preview_note: noPreviewNote(0) } : {}),
  };
  const log = { complete: true, photos: frames.length, scenes: scenes.length, options: k.options, no_preview: blind, read_ms: k.read_ms };
  if (args.show !== undefined) return { json: { ...head, shown: shown(scenes, args) }, log };
  const pages = Math.ceil(scenes.length / ROWS);
  const page = args.page ?? 1;
  if (page > pages) throw new ToolError("INVALID_ARGUMENTS", `There is no page ${page}: there are ${pages}.`, false);
  const from = (page - 1) * ROWS;
  const rows = scenes.slice(from, from + ROWS);
  // Without any preview at all there is no sheet, and exports would take too long to make one.
  if (rows.some((s) => (s.frames as Seen[]).some((f) => f.thumb))) await fillIn(ctx, rows, over);
  const blank = rows.flatMap((s) => rowOf(s, keysOf(s).map((key) => key.frame), COLS) as Seen[]).filter((f) => !f.thumb).length;
  const sheet = await sheetOf(rows, from);
  const json = {
    ...head, ...(blind > 0 ? { no_preview_note: noPreviewNote(blank) } : {}), page, pages, list: rows.map((s, i) => described(s, from + i + 1)),
    ...(sheet ? { sheet: { width: sheet.width, height: sheet.height, rows: sheet.rows, cols: sheet.cols } } : {}),
    timing: { read_ms: Math.round(k.read_ms) },
  };
  return { json, ...(sheet ? { image: sheet.jpeg } : {}), log };
}
