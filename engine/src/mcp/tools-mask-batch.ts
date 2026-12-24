// lr_create_mask_batch (GitHub issue #309; upstream's create_mask_batch [upstream claim: Automaat/lightroom-mcp@c1cda03
// plugin/LightroomMCP.lrplugin/HandlerMaskBatch.lua]): one AI mask of the same kind on each photo, between sessions, as
// the other Develop tools run (tools-develop.ts developTool). The mask is the entry lr_create_mask writes
// (params\mask-ops.ts applyOp), the photo's other masks written back with it; snapshot first, read back, then
// Lightroom's AI update and the wait for its answer (session\ai-wait.ts). Where Lightroom finds nothing, or its update
// fails, the mask is taken out of a fresh read of the table. While Lightroom still computes, nothing more is written to
// that photo (D16) and no further photo is started. Photos not open in Develop: that the update computes them
// is [upstream claim] (HandlerMaskBatch.lua) and [unverified] here until the group's check in Lightroom.

import { applyOp, correctionIds, KIND_LABELS, precheck, readTable, tableSettings, verifyTable, type AiKind, type CreateOp, type SdkSettings } from "../params/index.js";
import { CALL_BUDGET_MS } from "../library/index.js";
import { computeWithin, type AiTimings } from "../session/index.js";
import { UNANSWERED, WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError, originalMissing, toToolError } from "./errors.js";
import { DEVELOP_PLUGIN, developTool } from "./tools-develop.js";
import type { Budget } from "./tools-files.js";
import type { ToolContext, ToolOutput } from "./tools-shared.js";

export type MaskBatchArgs = { uuids: string[]; kind: AiKind; name?: string | undefined; sliders?: Record<string, number> | undefined };
/** A photo started late in the budget still gets this long; with the 30 s budget the call ends before the 50 s deadline (mcp\deadline.ts) [inference]. */
export const MIN_WAIT_MS = 15_000;
const timeout = { timeoutMs: WRITE_TIMEOUT_MS };

async function checkPhoto(ctx: ToolContext, uuid: string, before: SdkSettings): Promise<void> {
  ctx.deps.map.fromSdk(before); // a legacy process version is refused, nothing sent
  const photo = await ctx.deps.client.request("get_context", { photo_uuid: uuid });
  if (photo["file_format"] === "VIDEO") throw new ToolError("VIDEO_NOT_SUPPORTED", "This is a video; masks go on photos only.", false);
  const missing = originalMissing(photo);
  if (missing) throw missing;
}

/** Entry `id` taken out of the photo's table as it is now; the settings after, or `left`: why it may still be there. */
async function takeOut(ctx: ToolContext, uuid: string, id: string, last: SdkSettings, history_name: string): Promise<{ read_back: SdkSettings; left?: string; lost?: boolean }> {
  let read_back = last;
  try {
    read_back = (await ctx.deps.client.request("get_settings", { photo_uuid: uuid })).settings;
    const now = readTable(read_back);
    const kept = now.filter((e) => correctionIds([e])[0] !== id);
    if (kept.length === now.length) return { read_back };
    read_back = (await ctx.deps.client.request("apply_settings", { photo_uuid: uuid, settings: tableSettings(kept, true), history_name, put_back: true }, timeout)).read_back;
    const problems = verifyTable(kept, read_back);
    return problems.length > 0 ? { read_back, left: problems.join("; ") } : { read_back };
  } catch (err) {
    const e = toToolError(err);
    return { read_back, left: e.message, lost: UNANSWERED.has(e.code) };
  }
}

export async function createMaskBatch(ctx: ToolContext, args: MaskBatchArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }, timings: Partial<AiTimings> = {}): Promise<ToolOutput> {
  const op: CreateOp = { op: "create", kind: args.kind, name: args.name, sliders: args.sliders };
  precheck(op); // an unknown slider is refused before anything is sent
  const { client } = ctx.deps;
  let start: number | null = null;
  let stopped = false; // Lightroom still computes, or does not answer: the clock then reads the time as up, so no further photo starts
  const clock: Budget = { ms: budget.ms, now: () => (stopped ? Infinity : (start ??= budget.now(), budget.now())) };
  const need = { plugin: DEVELOP_PLUGIN, why: "it refuses other writes to a photo while its AI mask computes" };
  return developTool(ctx, "lr_create_mask_batch", args, args.uuids, "pre-mask-batch", clock, async (uuid, before, snapshotName) => {
    const t0 = performance.now();
    await checkPhoto(ctx, uuid, before);
    const plan = applyOp(readTable(before), op);
    const { id, name, kind, sliders } = plan.after ?? { id: plan.id, name: "", kind: plan.kind, sliders: {} };
    const snapshot = { id: (await client.request("create_snapshot", { photo_uuid: uuid, name: snapshotName }, timeout)).snapshot_id, name: snapshotName };
    const history_name = `AVG mask batch ${snapshotName.slice(-6)} ${args.kind}`;
    const written = (await client.request("apply_settings", { photo_uuid: uuid, settings: tableSettings(plan.entries, false), history_name }, timeout)).read_back;
    const answer = (status: string, read_back: SdkSettings, extra: Record<string, unknown> = {}) => ({ uuid, status, snapshot, history_name, read_back, ms: Math.round(performance.now() - t0), ...extra });
    const problems = verifyTable(plan.entries, written);
    if (problems.length > 0) {
      const back = await client.request("apply_snapshot", { photo_uuid: uuid, snapshot_id: snapshot.id, restore_view: true }, timeout);
      return answer("not_taken", back.read_back, { reason: `Lightroom did not take the mask as written (${problems.join("; ")}), so the photo was put back from the snapshot` });
    }
    const wait = Math.max(timings.computeMs ?? MIN_WAIT_MS, (start ?? budget.now()) + budget.ms - budget.now());
    const u = await computeWithin(client, { id, t: { uuid } }, wait, timings);
    if (u.kind === "computed") return answer("created", u.sdk, { mask: { id, name, kind, sliders }, computed_ms: u.computed_ms });
    if (u.kind === "stuck") {
      stopped = true;
      const byHand = `The mask is on the photo and nothing more was written to it. Once Lightroom has finished, the snapshot puts the photo back`;
      return u.failed
        ? answer("failed", written, { mask: { id, name, kind, sliders }, reason: `${u.why}. ${byHand}; the user should save their work and restart Lightroom first` })
        : answer("pending", written, { mask: { id, name, kind, sliders }, reason: `Lightroom has not finished this mask (${u.why}). ${byHand}; lr_get_preview shows whether it is there. Do not run this photo again: that adds a second mask` });
    }
    const out = await takeOut(ctx, uuid, id, written, `${history_name} revert`);
    if (out.lost) stopped = true;
    const gone = out.left ? `; taking the mask out again failed (${out.left}), so it may still be on the photo: the snapshot puts the photo back` : "; the mask was taken out again";
    if (u.kind === "not_found") return answer("nothing_found", out.read_back, { reason: `Lightroom found no ${KIND_LABELS[args.kind]} in this photo (its ErrorReason ${u.reason})${gone}` });
    return answer("failed", out.read_back, { reason: `${u.why}${gone}` });
  }, need);
}
