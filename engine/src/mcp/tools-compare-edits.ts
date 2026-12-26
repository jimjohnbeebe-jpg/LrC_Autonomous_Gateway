// lr_compare_edits (GitHub issue #309, group 3; upstream's compare_edits [upstream claim: Automaat/lightroom-mcp@c1cda03
// plugin/LightroomMCP.lrplugin/HandlerCompareEdits.lua, server/src/tool-contracts.ts], written anew on our plugin commands):
// one photo as it is now, 1-4 sets of Develop settings on temporary virtual copies, and a reference JPEG, in one
// labelled image with each cell's metrics. The photo itself is only read. Everything that can be refused is refused
// before the first copy: the arguments, the reference file, the versions, the photo, every variant's settings and the
// render of the photo as it is. From the first copy on nothing throws: a variant that fails is a row with its reason,
// and the copies are removed whatever happened (compare-copies.ts). An engine that is killed in between leaves
// copies named "AVG compare <hex> <n>": nothing runs then to remove them.
// Upstream refuses photos with an AI mask (HandlerCompareEdits.lua read()). A copy keeps a finished Sky or Subject mask,
// pixel for pixel [handle: docs\reports\phase11\MASK-COPY-324.md]; the other kinds are [unverified], so the masks Lightroom
// stored for each copy are compared with the photo's before the write and after the render, and a variant whose masks
// differ is not shown. An AI mask without a result is refused: Lightroom may finish it at any moment.

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { aggregate, referenceGap, summarize, type Metrics } from "../metrics/index.js";
import { MASK_TABLE_KEY, RESET_UNNAMED_KEYS, aiMaskUnfinished, hasAiMask, type SdkSettings } from "../params/index.js";
import { contactSheet, readReferenceJpeg, type ReferenceJpeg, type RenderedPreview } from "../preview/index.js";
import { UNANSWERED } from "../sync/target.js";
import { callCancelled } from "./call-context.js";
import { COPY_TIMING, TempCopies, type CopyTiming } from "./compare-copies.js";
import { ToolError, featureUnavailable, originalMissing, toToolError } from "./errors.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import { selectionFields } from "./held-view.js";
import { DECISIONS_PLUGIN, leftOpenOn, leftOpenReason, passthrough, settingChanges, type SetDevelopSettingsArgs } from "./tools-develop.js";
import type { Budget } from "./tools-files.js";
import { PREVIEW_QUALITY, needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export const MAX_VARIANTS = 4;
/** Each cell's render and the reference's size: two columns fill the image (sheet.ts), so more would not be seen. */
export const COMPARE_LONG_EDGE = 1000;
/** No variant is started later than this; the call itself answers `pending` at the call deadline and goes on (deadline.ts) [inference: the figure]. */
const COMPARE_BUDGET_MS = 120_000;

/** The supported way when copies cannot show an AI mask: without it, permanent copies were made instead (issue #324). */
const ONE_BY_ONE =
  "Instead, show the user the looks one at a time on the photo itself: lr_begin_session, lr_step, show the preview, then lr_end_session with outcome \"revert\" before the next look. " +
  "Do not make virtual copies for this unless the user asks for them.";

export type CompareArgs = { uuid: string; variants: Array<{ label: string; settings: SetDevelopSettingsArgs["settings"] }>; reference_path?: string | undefined };
export type CompareTiming = Budget & CopyTiming;
const realTiming = (): CompareTiming => ({ now: () => performance.now(), ms: COMPARE_BUDGET_MS, ...COPY_TIMING });

type Plan = { label: string } & ReturnType<typeof passthrough>;
type Row = { label: string; status: "compared" | "not_taken" | "failed" | "not_compared"; code?: string; reason?: string } & Record<string, unknown>;
type Job = { ctx: ToolContext; uuid: string; before: SdkSettings; tag: string; copies: TempCopies; timing: CompareTiming; measured: (m: Metrics) => Record<string, unknown> };

export function compareEdits(ctx: ToolContext, args: CompareArgs, timing: CompareTiming = realTiming()): Promise<ToolOutput> {
  return run(ctx, "lr_compare_edits", args, async () => {
    const sessions = sessionTools(ctx);
    const reference = args.reference_path === undefined ? null : await readReferenceJpeg(args.reference_path, COMPARE_LONG_EDGE, PREVIEW_QUALITY);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_compare_edits", DECISIONS_PLUGIN, "it has the commands that make and remove the copies");
    needRemoval(ctx);
    return sessions.whenIdle("lr_compare_edits", () => compare(ctx, args, reference, timing));
  });
}

/** Refused before any copy on a Lightroom that could not remove it again: Remove.lua needs 14.3 (Needs.lua, LrSelection.removeFromCatalog). */
function needRemoval(ctx: ToolContext): void {
  const hello = ctx.deps.client.hello();
  const [major = 0, minor = 0] = (hello?.lrc_version ?? "").split(".").map(Number);
  if (major > 14 || (major === 14 && minor >= 3)) return;
  throw featureUnavailable("Comparing edits on temporary copies", hello, "it needs Lightroom Classic 14.3 or later, which can remove the copies again. No copy was made.");
}

/** The photo read and every variant checked, or a refusal; nothing is sent that changes anything. */
async function prepare(ctx: ToolContext, args: CompareArgs): Promise<{ filename: string | null; before: SdkSettings; plans: Plan[]; now: RenderedPreview }> {
  const { client, map } = ctx.deps;
  const open = leftOpenOn(ctx, args.uuid);
  if (open) throw new ToolError("SESSION_LEFT_OPEN", `No copy was made: ${leftOpenReason(open.session_id)}.`, false, { session_id: open.session_id });
  const photo = await client.request("get_context", { photo_uuid: args.uuid });
  const filename = typeof photo["filename"] === "string" ? photo["filename"] : null;
  if (photo["file_format"] === "VIDEO") throw new ToolError("VIDEO_NOT_SUPPORTED", `${filename ?? args.uuid} is a video; only photos are compared.`, false);
  const missing = originalMissing(photo);
  if (missing) throw missing;
  const before = (await client.request("get_settings", { photo_uuid: args.uuid })).settings;
  if (aiMaskUnfinished(before)) {
    throw new ToolError("AI_MASK_UNFINISHED", "This photo has an AI mask without a result: Lightroom has not finished it, or found nothing for it. No copy was made. lr_update_ai_settings computes it; then call this again. " + ONE_BY_ONE, false);
  }
  const view = map.fromSdk(before);
  const plans = args.variants.map(({ label, settings }) => {
    try {
      return { label, ...passthrough(map, settings, { processVersion: view.process_version, pipeline: view.pipeline, hdr: view.hdr }) };
    } catch (err) {
      const e = toToolError(err);
      throw new ToolError(e.code, `Variant "${label}": ${e.message} No copy was made.`, false, e.details);
    }
  });
  const now = await render(ctx, args.uuid);
  return { filename, before, plans, now };
}

const render = (ctx: ToolContext, uuid: string): Promise<RenderedPreview> => ctx.deps.previews.render({ longEdge: COMPARE_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });

async function compare(ctx: ToolContext, args: CompareArgs, reference: ReferenceJpeg | null, timing: CompareTiming): Promise<ToolOutput> {
  const start = timing.now();
  const { filename, before, plans, now } = await prepare(ctx, args);
  const selection = await selected(ctx);
  const range = reference ? aggregate([reference.metrics.perceptual]) : null;
  const measured = (m: Metrics): Record<string, unknown> => {
    const { regions: _regions, ...metrics } = summarize(m);
    return { metrics, ...(range ? { reference_gap: referenceGap(m.perceptual, range) } : {}) };
  };
  const tag = randomUUID().slice(0, 8);
  const copies = new TempCopies(ctx, { uuid: args.uuid, filename }, `AVG compare ${tag}`, timing);
  const job: Job = { ctx, uuid: args.uuid, before, tag, copies, timing, measured };
  const variants: Row[] = [];
  const cells = [{ image: now.jpeg, label: "1 NOW" }];
  let stop: string | null = null;
  let cleaned: Awaited<ReturnType<TempCopies["removeAll"]>>;
  try {
    for (const [i, plan] of plans.entries()) {
      stop ??= callCancelled() ? "the call was cancelled" : timing.now() - start > timing.ms ? "time was up" : null;
      if (stop) {
        variants.push({ label: plan.label, status: "not_compared", reason: stop });
        continue;
      }
      const { row, preview, halt } = await tryVariant(job, plan, i + 1);
      stop = halt;
      if (preview) {
        cells.push({ image: preview.jpeg, label: `${cells.length + 1} ${plan.label}` });
        row["cell"] = cells.length;
      }
      variants.push(row);
    }
  } finally {
    cleaned = await copies.removeAll();
  }
  if (reference) cells.push({ image: reference.jpeg, label: `${cells.length + 1} REFERENCE` });
  const after = await selected(ctx);
  const restored = selection === null || after === null ? null : selection === after;
  const compared = variants.filter((v) => v.status === "compared").length;
  // A failure here must not lose what the cleanup found, so it is a note.
  let note = "No variant could be compared, so there is no image.";
  const drawn = compared > 0 ? contactSheet(cells, { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY }) : null;
  const sheet = await drawn?.catch((err: unknown) => void (note = `The image could not be put together: ${toToolError(err).message}`)) ?? null;
  const json = {
    ok: true,
    uuid: args.uuid,
    ...(cleaned.left_behind.length > 0 ? { left_behind: cleaned.left_behind } : {}),
    copies_removed: cleaned.removed,
    ...selectionFields(restored),
    ...(sheet ? { image: { width: sheet.width, height: sheet.height, cells: cells.length } } : { note }),
    now: { cell: 1, ...measured(now.metrics) },
    variants,
    ...(reference ? { reference: { path: args.reference_path, ...(sheet ? { cell: cells.length } : {}), width: reference.width, height: reference.height, metrics: measured(reference.metrics)["metrics"] } } : {}),
    undo_note: "The photo itself was not changed. Lightroom's Edit > Undo may bring a removed copy back: do not call lr_undo_last_step for this.",
  };
  return { json, ...(sheet ? { image: sheet.jpeg } : {}), log: { variants: variants.map(({ label, status, code, reason }) => ({ label, status, code, reason })), copies_removed: cleaned.removed, left_behind: cleaned.left_behind, selection_restored: restored } };
}

/** One variant as a row, never an error. `halt`: why no further one is started, when Lightroom stopped answering. */
async function tryVariant(job: Job, plan: Plan, n: number): Promise<{ row: Row; preview?: RenderedPreview; halt: string | null }> {
  try {
    return { ...(await variant(job, plan, n)), halt: null };
  } catch (err) {
    const e = toToolError(err);
    return { row: { label: plan.label, status: "failed", code: e.code, reason: e.message }, halt: UNANSWERED.has(e.code) ? "Lightroom stopped answering during an earlier variant" : null };
  }
}

/** On a photo with an AI mask, refuse a copy whose stored masks, Lightroom's computed data included, are not the photo's. */
function sameAiMasks(photo: SdkSettings, copy: SdkSettings): void {
  if (!hasAiMask(photo) || isDeepStrictEqual(photo[MASK_TABLE_KEY], copy[MASK_TABLE_KEY])) return;
  throw new ToolError("COPY_DIFFERS", `The copy's masks are not the photo's: Lightroom changed an AI mask on it, so this variant is not shown. ${ONE_BY_ONE}`, false);
}

/** A copy, checked to start from the photo's settings, the variant written and read back, and its exact render. */
async function variant(job: Job, plan: Plan, n: number): Promise<{ row: Row; preview?: RenderedPreview }> {
  const { ctx, before, timing } = job;
  const { client, map } = ctx.deps;
  const cancelled = (): void => {
    if (callCancelled()) throw new ToolError("CANCELLED", "The call was cancelled.", false);
  };
  ctx.deps.allowQuiet?.();
  const copy = await job.copies.make(n);
  cancelled();
  const own = (await client.request("get_settings", { photo_uuid: copy.uuid })).settings;
  const differs = Object.keys(settingChanges(map, before, own, RESET_UNNAMED_KEYS).changed);
  sameAiMasks(before, own);
  if (differs.length > 0) throw new ToolError("COPY_DIFFERS", `The copy does not have the settings the photo had when this call started (${differs.join(", ")}), so this variant would not compare.`, true);
  ctx.deps.allowQuiet?.();
  const name = `AVG compare ${job.tag} ${n}`;
  // Not set_develop_settings: it takes a snapshot, and one taken on a copy stays on the master after the copy is gone
  // [handle: docs\reports\phase11\DEVELOP-PARITY.md, run 4].
  const r = await client.request("apply_settings", { photo_uuid: copy.uuid, settings: plan.sdk, history_name: name }, { timeoutMs: timing.writeMs });
  const not_taken = map.verifyReadback(plan.sdk, r.read_back);
  if (not_taken.length > 0) return { row: { label: plan.label, status: "not_taken", not_taken, reason: `Lightroom did not take ${not_taken.map((m) => m.sdk_key).join(", ")} as written, so this variant is not shown` } };
  cancelled();
  ctx.deps.allowQuiet?.();
  const preview = await render(ctx, copy.uuid);
  if (hasAiMask(before)) sameAiMasks(before, (await client.request("get_settings", { photo_uuid: copy.uuid })).settings); // computed again meanwhile
  const { changed } = settingChanges(map, before, r.read_back, plan.raw);
  return { row: { label: plan.label, status: "compared", changed, ...(plan.unranged.length > 0 ? { unranged: plan.unranged } : {}), ...job.measured(preview.metrics) }, preview };
}

/** The selected photos as one string to compare: how many, the active one, then the others in any order (100 read); "none" without a selection, null when it cannot be read. */
async function selected(ctx: ToolContext): Promise<string | null> {
  try {
    const r = await ctx.deps.client.request("get_selection", { max: 100 });
    const [active, ...others] = r.photos.map((p) => p.uuid ?? "?");
    return JSON.stringify([r.count, active, r.count > r.photos.length ? null : others.sort()]);
  } catch (err) {
    return toToolError(err).code === "NO_ACTIVE_PHOTO" ? "none" : null;
  }
}
