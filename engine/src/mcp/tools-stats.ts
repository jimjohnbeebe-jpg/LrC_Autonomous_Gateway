// lr_get_photo_stats (issue #216, after Automaat's get_photo_stats [upstream claim: Automaat/lightroom-mcp
// 1040453 server/src/photo-stats.ts getPhotoStats]): the metrics summary, sharpness included, of up to
// MAX_STATS_PHOTOS photos named by uuid, without a session and without changing anything. Each photo is
// the exact export at STATS_LONG_EDGE through the uuid preview path (export_preview with photo_uuid,
// preview\service.ts), the selection untouched; it is never the engine's last render, so lr_get_metrics
// keeps describing the photo last previewed. Photos are measured one at a time, in the order given; a
// photo that fails gets its own error and the next one runs. The call stops starting photos when the
// client cancels it (call-context.ts callCancelled) or after the call budget (library\files.ts
// CALL_BUDGET_MS), and returns the rest as `not_yet`. It runs between sessions, as lr_export_photos does:
// its exports would compete with a session's previews for Lightroom's exporter [inference].
// `color_boxes` (issue #420): one colour read on each photo's own box, on an even patch, and compared with the first box's
// photo (CIEDE2000). When the call stops early, `next` asks for that photo again, since the engine keeps no colours.

import { CALL_BUDGET_MS } from "../library/index.js";
import { EVEN_SPREAD, PATCH_MIN_PX, deltaE00, summarize, type DeltaE, type Lab, type RegionBox } from "../metrics/index.js";
import { choosePatches, measureAgain, type RenderedPreview } from "../preview/index.js";
import { callCancelled } from "./call-context.js";
import { toToolError } from "./errors.js";
import type { Budget } from "./tools-files.js";
import { PREVIEW_QUALITY, ms, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export const MAX_STATS_PHOTOS = 20;
/** Enough for the metrics; sharpness is measured at 512 px whatever the size [inference: the smallest preview size, tools-shared.ts MIN_LONG_EDGE]. */
export const STATS_LONG_EDGE = 800;

export type PhotoStatsArgs = { uuids: string[]; color_boxes?: Array<{ uuid: string; box: RegionBox }> | undefined };

type ColorReading = { lab: Lab; patch: RegionBox | null; spread?: number; note?: string; delta_e_00?: DeltaE };

type PhotoStats =
  | { uuid: string; ok: true; width: number; height: number; metrics: Record<string, unknown>; color?: ColorReading; ms: number }
  | { uuid: string; ok: false; error: { code: string; message: string } };

export async function getPhotoStats(ctx: ToolContext, args: PhotoStatsArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_get_photo_stats", args, async () => {
    await ctx.deps.ensureBridge();
    const measure = () => measureAll(ctx, args, budget);
    return ctx.sessions ? ctx.sessions.whenIdle("lr_get_photo_stats", measure) : measure();
  });
}

async function measureAll(ctx: ToolContext, { uuids: asked, color_boxes = [] }: PhotoStatsArgs, budget: Budget): Promise<ToolOutput> {
  // The reference first: a call that runs out of time must not leave readings with nothing to compare them with (Greptile, PR #431).
  const reference = color_boxes[0]?.uuid;
  const at = reference === undefined ? -1 : asked.indexOf(reference);
  const uuids = at > 0 ? [asked[at] as string, ...asked.filter((_, i) => i !== at)] : asked;
  const boxes = new Map(color_boxes.map((b) => [b.uuid, b.box]));
  const started = performance.now();
  const start = budget.now();
  const photos: PhotoStats[] = [];
  let left: string[] = [];
  let cancelled = false;
  for (const [i, uuid] of uuids.entries()) {
    cancelled = callCancelled();
    if (cancelled || (i > 0 && budget.now() - start > budget.ms)) {
      left = uuids.slice(i);
      break;
    }
    photos.push(await measureOne(ctx, uuid, boxes.get(uuid)));
  }
  const measured = photos.filter((p) => p.ok).length;
  if (at > 0) photos.splice(Math.min(at, photos.length - 1), 0, ...photos.splice(0, 1)); // back in the order given
  const again = reference !== undefined && left.some((u) => boxes.has(u)) && !left.includes(reference) ? `, plus ${reference}, whose color the others are compared with, first in color_boxes` : "";
  const json = {
    ok: true,
    long_edge: STATS_LONG_EDGE,
    photos,
    ...(reference === undefined ? {} : { color_reference: compareColors(photos, reference) }),
    counts: { measured, failed: photos.length - measured },
    ...(left.length > 0 ? { not_yet: left, next: `${cancelled ? "The call was cancelled" : "Time is up for this call"}: call again with uuids = not_yet (${left.length} photos)${again}.` } : {}),
    timings: { total_ms: ms(started) },
  };
  return { json, log: { counts: json.counts, not_yet: left.length, ...(cancelled ? { cancelled: true } : {}), total_ms: json.timings.total_ms } };
}

/** Each reading's difference from the reference photo's, filled in; returns what the answer says of the reference. */
function compareColors(photos: readonly PhotoStats[], uuid: string): Record<string, unknown> {
  const from = photos.find((p) => p.uuid === uuid && p.ok);
  const lab = from?.ok ? from.color?.lab : undefined;
  if (!lab) return { uuid, measured: false, note: "This photo was not measured, so no photo's color was compared with it." };
  for (const p of photos) if (p.ok && p.color && p.uuid !== uuid) p.color.delta_e_00 = deltaE00(lab, p.color.lab);
  return { uuid, measured: true };
}

async function readColor(preview: RenderedPreview, box: RegionBox): Promise<ColorReading> {
  const patch = (await choosePatches(preview, [box]))[0] ?? null;
  const region = (await measureAgain(preview, [{ label: "color", box, patch: patch?.box }])).regions[0];
  if (!region) throw new Error("the box was not measured");
  if (!patch) return { lab: region.lab, patch: null, note: `the box is ${region.rect.width} x ${region.rect.height} px at this size, too small for an even patch (${PATCH_MIN_PX} px a side): the median of the whole box, edges included` };
  return { lab: region.lab, patch: patch.box, spread: patch.spread, ...(patch.spread > EVEN_SPREAD ? { note: "no even patch in this box: read its color with care" } : {}) };
}

async function measureOne(ctx: ToolContext, uuid: string, box?: RegionBox): Promise<PhotoStats> {
  try {
    const preview = await ctx.deps.previews.render({ longEdge: STATS_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
    const { regions: _regions, ...metrics } = summarize(preview.metrics);
    return { uuid, ok: true, width: preview.width, height: preview.height, metrics, ...(box ? { color: await readColor(preview, box) } : {}), ms: preview.timings.total_ms };
  } catch (err) {
    const e = toToolError(err);
    return { uuid, ok: false, error: { code: e.code, message: e.message } };
  }
}
