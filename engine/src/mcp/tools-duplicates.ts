// lr_find_duplicates (issue #309 group 3; upstream's find_duplicate_groups [upstream claim: Automaat/lightroom-mcp@c1cda03
// server/src/duplicate-groups.ts groupSamples, rankGroup]): near-identical frames shot close together, among photos named
// by uuid, each group ranked by sharpness with the exposure evened out (metrics\evened.ts, issue #335) and then clipping. Nothing is written. Each photo is the fast preview of
// lr_get_contact_sheet (tools-preview-fast.ts renderFast), hashed (metrics\dhash.ts) and measured; its capture time is
// get_metadata's `capture_seconds` (Metadata.lua), since the text lr_get_metadata shows follows the user's locale.
//
// A call stops starting photos after the call budget, as the contact sheet does. What it read is kept for KEEP_MS, so the
// same call again goes on where it stopped: every group needs all the photos, hence no "call with not_yet". A photo edited
// since, or in another catalog, is read again. A photo that failed is kept as failed until a call has gone through all.

import { CALL_BUDGET_MS } from "../library/index.js";
import { dHash, evenedSharpness, hashDistance, toneCells } from "../metrics/index.js";
import { UNANSWERED } from "../sync/target.js";
import { describeBracket, findBrackets, type Exposure, type Sample } from "./brackets.js";
import { callCancelled } from "./call-context.js";
import { featureUnavailable, toToolError } from "./errors.js";
import type { Budget } from "./tools-files.js";
import { STALE_NOTE, renderFast } from "./tools-preview-fast.js";
import { MIN_LONG_EDGE, PREVIEW_QUALITY, ms, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export const MAX_DUPLICATE_PHOTOS = 100;
export const DEFAULT_WINDOW_SECONDS = 5;
export const DEFAULT_MAX_DISTANCE = 10;
/** Upstream's five minutes [upstream claim: the same file, `expires`]. */
export const KEEP_MS = 300_000;

export type FindDuplicatesArgs = { uuids: string[]; time_window_seconds?: number | undefined; max_distance?: number | undefined };

/** More clipping than this above the group's least, in percent of the frame, puts a photo below the others however sharp [inference: the figure; issue #335 saw 36 %]. */
export const HEAVY_CLIPPING_PCT = 10;

export type { Sample };
type Failure = { uuid: string; code: string; message: string };
type Kept = { until: number; version: string; sample?: Sample; failure?: Failure };

const kept = new WeakMap<ToolContext, Map<string, Kept>>();

/** By capture time, then uuid, each photo joins the first group in which it is within both limits of EVERY member. */
export function groupSamples(samples: readonly Sample[], window: number, distance: number): Sample[][] {
  const groups: Sample[][] = [];
  for (const s of [...samples].sort((a, b) => a.seconds - b.seconds || (a.shown.uuid < b.shown.uuid ? -1 : 1))) {
    const group = groups.find((g) => g.every((m) => Math.abs(m.seconds - s.seconds) <= window && hashDistance(m.hash, s.hash) <= distance));
    if (group) group.push(s);
    else groups.push([s]);
  }
  return groups;
}

/**
 * The group's photos best first, the keeper, and what a person should look at before trusting it. A cached preview is no
 * reason: nearly every one is (`stale_note`). Copies of one file have one focus, so the file is ranked by its sharpest
 * photo and its copies among themselves by clipping only; when the best file has several, none is the keeper (issue #335).
 */
export function rankGroup(group: readonly Sample[], complete: boolean): Record<string, unknown> {
  const least = Math.min(...group.map((s) => s.shown.clipped_pct));
  const rows = group.map((s) => ({
    file: s.file, shown: s.shown, heavy: s.shown.clipped_pct > least + HEAVY_CLIPPING_PCT ? 1 : 0,
    sharp: Math.max(...group.filter((o) => o.file === s.file).map((o) => o.shown.sharpness_evened)),
  }));
  rows.sort((a, b) => a.heavy - b.heavy || b.sharp - a.sharp || a.shown.clipped_pct - b.shown.clipped_pct);
  const photos = rows.map((r) => r.shown);
  const [first] = rows as [(typeof rows)[number]];
  const best = first.shown;
  const others = rows.filter((r) => r.file !== first.file);
  const copies = others.length < rows.length - 1;
  const tie = others[0] !== undefined && others[0].heavy === first.heavy && first.sharp === others[0].sharp && best.clipped_pct === others[0].shown.clipped_pct;
  const reasons = [
    ...(complete ? [] : ["incomplete"]),
    ...(copies ? ["same_capture"] : []),
    ...(tie ? ["tie"] : others.some((o) => first.sharp < o.sharp * 1.1) ? ["small_sharpness_gap"] : []),
    ...(photos.some((p) => p.clipped_pct < best.clipped_pct) ? ["more_clipping"] : []),
    ...(photos.some((p) => p.width !== best.width || p.height !== best.height) ? ["different_preview_sizes"] : []),
  ];
  return { suggested_keeper: complete && !tie && !copies ? best.uuid : null, needs_review: reasons.length > 0, review_reasons: reasons, photos };
}

type Metadata = Record<string, unknown>;

/** One photo's preview, hashed and measured, or why it cannot be compared. Only a lost connection ends the call. */
async function read(ctx: ToolContext, uuid: string, seconds: number, meta: Metadata): Promise<Pick<Kept, "sample" | "failure">> {
  try {
    const { preview } = await renderFast(ctx, { longEdge: MIN_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
    const text = (key: string): string | null => (typeof meta[key] === "string" && meta[key] !== "" ? (meta[key] as string) : null);
    const copy = text("copy_name");
    const { sharpness, clip_high_tone_pct, clip_low_pct } = preview.metrics;
    const shown: Sample["shown"] = {
      uuid, filename: text("filename"), ...(copy ? { copy_name: copy } : {}), capture_time: text("capture_time"), sharpness: sharpness ?? 0, sharpness_evened: evenedSharpness(preview.metrics),
      clipped_pct: Math.round((clip_high_tone_pct + clip_low_pct) * 1e4) / 1e4, width: preview.width, height: preview.height, stale_possible: preview.source === "thumbnail",
    };
    const exposure = meta.exposure ? (meta.exposure as Exposure) : undefined;
    return { sample: { seconds, hash: await dHash(preview.jpeg), cells: await toneCells(preview.jpeg), exposure, file: text("path") ?? uuid, shown } };
  } catch (err) {
    const e = toToolError(err);
    if (e.code === "BRIDGE_DISCONNECTED") throw e;
    return { failure: { uuid, code: e.code, message: e.message } };
  }
}

/** The photo's metadata with its capture time, or why it has none that can be compared. */
async function capture(ctx: ToolContext, uuid: string): Promise<{ meta: Metadata; seconds: number; version: string } | Failure> {
  const { client } = ctx.deps;
  try {
    const meta = await client.request("get_metadata", { photo_uuid: uuid });
    if (meta.capture_seconds === false) return { uuid, code: "NO_CAPTURE_TIME", message: "Lightroom has no capture time for this photo." };
    if (meta.capture_seconds !== undefined) return { meta, seconds: meta.capture_seconds, version: `${meta.last_edit ?? ""}|${meta.catalog_path ?? ""}` };
    const why = meta.errors?.find((e) => e.startsWith("dateTimeOriginal"));
    if (why) return { uuid, code: "READ_FAILED", message: why };
  } catch (err) {
    const e = toToolError(err, client.hello());
    if (UNANSWERED.has(e.code)) throw e;
    return { uuid, code: e.code, message: e.message };
  }
  throw featureUnavailable("lr_find_duplicates", client.hello(), "this LrC-AVG plugin does not send the capture time it needs. Update the plugin, then restart Lightroom so it loads it.");
}

const OLD_PLUGIN = "Exposure brackets were not looked for: this LrC-AVG plugin does not send the exposure settings. Update the plugin, then restart Lightroom.";

async function readAll(ctx: ToolContext, uuids: readonly string[], budget: Budget) {
  const store = kept.get(ctx) ?? new Map<string, Kept>();
  kept.set(ctx, store);
  const start = budget.now();
  for (const [uuid, k] of store) if (k.until <= start) store.delete(uuid);
  const samples: Sample[] = [];
  const failed: Failure[] = [];
  let read_now = 0;
  let old_plugin = false;
  for (const [i, uuid] of uuids.entries()) {
    const cancelled = callCancelled();
    if (cancelled) return { samples, failed, left: uuids.slice(i), cancelled, old_plugin };
    const c = await capture(ctx, uuid);
    if ("code" in c) {
      failed.push(c);
      continue;
    }
    old_plugin ||= c.meta["exposure"] === undefined;
    let k = store.get(uuid);
    if (k?.version !== c.version) {
      // At least one photo a call, however slow, so that calling again always gets further.
      if (read_now > 0 && budget.now() - start > budget.ms) return { samples, failed, left: uuids.slice(i), cancelled, old_plugin };
      read_now++;
      k = { until: budget.now() + KEEP_MS, version: c.version, ...(await read(ctx, uuid, c.seconds, c.meta)) };
      store.set(uuid, k);
    }
    if (k.sample) samples.push(k.sample);
    if (k.failure) failed.push(k.failure);
  }
  for (const f of failed) store.delete(f.uuid); // asked again, they are tried again
  return { samples, failed, left: [], cancelled: false, old_plugin };
}

export function findDuplicates(ctx: ToolContext, args: FindDuplicatesArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_find_duplicates", args, async () => {
    await ctx.deps.ensureBridge();
    const find = async (): Promise<ToolOutput> => {
      const started = performance.now();
      const limits = { time_window_seconds: args.time_window_seconds ?? DEFAULT_WINDOW_SECONDS, max_distance: args.max_distance ?? DEFAULT_MAX_DISTANCE };
      const { samples, failed, left, cancelled, old_plugin } = await readAll(ctx, args.uuids, budget);
      const complete = left.length === 0;
      const { brackets, rest } = findBrackets(samples, limits.time_window_seconds);
      const all = groupSamples(rest, limits.time_window_seconds, limits.max_distance);
      const groups = all.filter((g) => g.length > 1).map((g) => rankGroup(g, complete));
      const json = {
        ok: true,
        complete,
        ...limits,
        groups,
        brackets: brackets.map((b) => describeBracket(b, complete)),
        ...(old_plugin ? { brackets_note: OLD_PLUGIN } : {}),
        ungrouped: all.filter((g) => g.length === 1).map((g) => g[0]!.shown.uuid),
        failed,
        counts: { compared: samples.length, groups: groups.length, brackets: brackets.length, failed: failed.length },
        ...(complete ? {} : { not_yet: left, next: `${cancelled ? "The call was cancelled" : "Time is up for this call"}: call again with ALL the same uuids, not only not_yet (${left.length} photos), and the same limits. The photos already read are kept for 5 minutes. Until then the groups can still change.` }),
        ...(failed.length > 0 ? { failed_note: "The photos in `failed` were not compared: one may belong in a group." } : {}),
        ...(samples.some((s) => s.shown.stale_possible) ? { stale_note: STALE_NOTE } : {}),
        timings: { total_ms: ms(started) },
      };
      return { json, log: { complete, counts: json.counts, not_yet: left.length, ...(cancelled ? { cancelled: true } : {}), total_ms: json.timings.total_ms } };
    };
    return ctx.sessions ? ctx.sessions.whenIdle("lr_find_duplicates", find) : find();
  });
}
