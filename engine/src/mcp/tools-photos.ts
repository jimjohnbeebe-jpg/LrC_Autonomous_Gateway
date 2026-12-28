// GitHub issue #309 (upstream v0.32.0 parity): lr_rotate_photos, lr_smart_previews and lr_get_catalog_info; the plugin's
// Rotate.lua, SmartPreviews.lua and CatalogInfo.lua. The two that write run between sessions, one photo per command, as
// lr_set_rating does (tools-catalog.ts), and answer from what Lightroom read back, never from its return value.
// A plugin older than these commands answers unknown_command, which reaches Claude as FEATURE_UNAVAILABLE (errors.ts).

import { historyNotices, lightroomNotices, updateNotices, type CommandResult } from "../bridge/index.js";
import { CALL_BUDGET_MS, TURNS, catalogRef, writeEach, type Turn } from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { sourceFields } from "./active-source.js";
import { describeGuard } from "./catalog-guard.js";
import { ToolError } from "./errors.js";
import { featureReport } from "./lightroom-support.js";
import { written } from "./tools-catalog.js";
import { leftOpenOn, leftOpenReason } from "./tools-develop.js";
import { eachInBudget, type Budget } from "./tools-files.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type RotateArgs = { uuids: string[]; direction: Turn };

/** An unanswered turn: the photo may be turned already, and another call would turn it again. */
function maybeTurned(err: unknown): unknown {
  const details = err instanceof ToolError ? (err.details as { maybe_written?: string } | undefined) : undefined;
  if (!(err instanceof ToolError) || details?.maybe_written === undefined) return err;
  const look = `${details.maybe_written} may already be turned: look at it (lr_get_preview with its uuid, or develop.sdk.orientation from lr_get_metadata with raw: true) before turning it again.`;
  return new ToolError(err.code, `${err.message} ${look}`, false, err.details);
}

const realBudget = (): Budget => ({ now: () => performance.now(), ms: CALL_BUDGET_MS });

/**
 * The time counts from the call, waiting for another tool included: a run that outlives the call's deadline
 * (deadline.ts) would go on turning photos the caller cannot see, and a second call would turn them again.
 */
export function rotatePhotos(ctx: ToolContext, args: RotateArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const start = budget.now();
  return run(ctx, "lr_rotate_photos", args, async () => {
    const turns = TURNS[args.direction];
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_rotate_photos", async () => {
      const out = await writeEach(
        args.uuids,
        async (uuid) => {
          const open = leftOpenOn(ctx, uuid);
          if (open) throw new ToolError("SESSION_LEFT_OPEN", `Not turned: ${leftOpenReason(open.session_id)}.`, false);
          return ctx.deps.client.request("rotate_photo", { photo_uuid: uuid, direction: args.direction, turns }, { timeoutMs: WRITE_TIMEOUT_MS });
        },
        (r) => (r.after === turns[r.before] ? null : `Lightroom read back orientation ${r.after}, not ${String(turns[r.before])} (it was ${r.before}). Look at the photo before turning it again.`),
        "orientation",
        "ROTATION_NOT_TAKEN",
        () => budget.now() - start > budget.ms,
      ).catch((err: unknown) => {
        throw maybeTurned(err);
      });
      const back = args.direction === "left" ? "right" : "left";
      const left = out.not_yet ?? [];
      const next = `Time is up for this call: the ${left.length} photos in not_yet were not turned. Call again with uuids = not_yet only, and the same direction.`;
      return written(out, { direction: args.direction, ...(left.length > 0 ? { not_yet: left, next } : {}), undo: `To turn photos back, call lr_rotate_photos once with direction "${back}" and the uuids in \`photos\`.` });
    });
  });
}

/** One build or remove [inference: the figure, as an export's, library\files.ts EXPORT_PHOTO_TIMEOUT_MS; a build reads and encodes the whole original]. */
export const SMART_PREVIEW_TIMEOUT_MS = 120_000;

export type SmartPreviewArgs = { uuids: string[]; action: "status" | "build" | "remove"; confirm?: boolean | undefined };
type SmartPreview = CommandResult<"smart_preview">;

const REFUSED: Record<NonNullable<SmartPreview["refused"]>, string> = {
  unsupported_video: "Lightroom makes no Smart Preview of a video.",
  original_offline: "The original file is not on disk: a Smart Preview cannot be built without it, and an existing one is then the only copy Lightroom can edit. Nothing was done.",
  original_unknown: "Whether the original file is on disk could not be read, so nothing was done.",
  status_unknown: "Whether the photo has a Smart Preview could not be read, so nothing was removed.",
  busy: "Lightroom is still working on this original's Smart Preview from an earlier call: read the status later.",
};

/** Why a build or remove did not do what was asked, or null: the read-back decides. */
function smartPreviewProblem(r: SmartPreview, action: "build" | "remove"): { code: string; message: string } | null {
  if (r.refused !== undefined) return { code: r.refused.toUpperCase(), message: REFUSED[r.refused] };
  if (r.after === (action === "build" ? "present" : "absent")) return null;
  const said = r.write_error !== undefined ? `raised an error: ${r.write_error}` : `answered "${r.result ?? "nothing"}"${r.detail !== undefined ? ` (${r.detail})` : ""}`;
  return { code: action === "build" ? "NOT_BUILT" : "NOT_REMOVED", message: `Lightroom ${said}, and the Smart Preview reads back ${r.after ?? "unknown"}.` };
}

export function smartPreviews(ctx: ToolContext, args: SmartPreviewArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  return run(ctx, "lr_smart_previews", args, async () => {
    const { action } = args;
    if (action === "remove" && args.confirm !== true) {
      throw new ToolError("CONFIRM_REQUIRED", "Removing Smart Previews takes away editing while the originals are offline: ask the user, then call again with confirm: true.", false);
    }
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    const work = async (): Promise<ToolOutput> => {
      const photos: Array<Record<string, unknown>> = [];
      const refused: Array<Record<string, unknown>> = [];
      const { failed, left } = await eachInBudget(args.uuids, budget, () => ({ photos, failed: refused }), async (uuid) => {
        const payload = action === "remove" ? { photo_uuid: uuid, action, confirm: true as const } : { photo_uuid: uuid, action };
        const r = await ctx.deps.client.request("smart_preview", payload, action === "status" ? {} : { timeoutMs: SMART_PREVIEW_TIMEOUT_MS });
        const who = { uuid, filename: r.filename ?? null, ...(r.copy_name ? { copy_name: r.copy_name } : {}), ...(r.path ? { path: r.path } : {}) };
        const read = { ...who, original: r.original, before: r.before };
        if (action === "status") return void photos.push({ ...who, smart_preview: r.before, original: r.original });
        const seen = { ...read, after: r.after ?? r.before };
        const problem = smartPreviewProblem(r, action);
        if (problem) refused.push({ ...seen, ...problem });
        else photos.push({ ...seen, changed: r.before !== r.after });
      });
      const failures = [...refused, ...failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message }))];
      const next = `Time is up for this call: call again with uuids = not_yet (${left.length} photos) and the same other arguments.`;
      const json = { action, photos, failed: failures, ...(left.length > 0 ? { not_yet: left, next } : {}) };
      return { json, log: { action, done: photos.length, failed: failures.length, not_yet: left.length } };
    };
    return action === "status" ? work() : sessions.whenIdle("lr_smart_previews", work);
  });
}

/** lr_get_catalog_info: reads no photo, so none need be selected, and a session may be open. */
export function getCatalogInfo(ctx: ToolContext, args: Record<string, never>): Promise<ToolOutput> {
  return run(ctx, "lr_get_catalog_info", args, async () => {
    await ctx.deps.ensureBridge();
    const r = await ctx.deps.client.request("get_catalog_info", {});
    const source = await sourceFields(ctx);
    const hello = ctx.deps.client.hello();
    const engine = ctx.deps.engineVersion ?? null;
    const json = {
      catalog: catalogRef(r.path),
      ...source,
      platform: r.platform,
      lightroom_version: hello?.lrc_version ?? null,
      plugin_version: hello?.plugin_version ?? null,
      engine_version: engine,
      approved_catalogs: describeGuard(r.guard),
      develop_history_recording: r.record_history ?? null,
      notices: [...historyNotices(r.record_history), ...lightroomNotices(hello?.lrc_version), ...updateNotices(hello?.plugin_version, engine)],
      features: featureReport(hello?.lrc_version, r.features),
    };
    return { json, log: { catalog: r.path } };
  });
}
