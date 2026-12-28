// lr_create_mask_batch (GitHub issue #309; upstream's create_mask_batch [upstream claim: Automaat/lightroom-mcp@c1cda03
// plugin/LightroomMCP.lrplugin/HandlerMaskBatch.lua]): one AI mask of the same kind on each photo, between sessions, as
// the other Develop tools run (tools-develop.ts developTool). The mask is the entry lr_create_mask writes
// (params\mask-ops.ts applyOp), the photo's other masks written back with it; snapshot first, read back, then
// Lightroom's AI update and the wait for its answer (session\ai-wait.ts). Where Lightroom finds nothing, or its update
// fails, the mask is taken out of a fresh read of the table. While Lightroom still computes, nothing more is written to
// that photo (D16) and no further photo is started; none either after a mask was left on a photo. Photos not open in Develop: that the update computes them
// is [upstream claim] (HandlerMaskBatch.lua); Sky on two raws in one call worked [handle: docs\reports\phase11\DEVELOP-309.md, run 4].

import { applyOp, correctionIds, KIND_LABELS, precheck, readTable, tableSettings, verifyTable, type AiKind, type CreateOp, type SdkSettings } from "../params/index.js";
import { CALL_BUDGET_MS } from "../library/index.js";
import { checkNewerSliders, computeWithin, type AiTimings } from "../session/index.js";
import { WRITE_TIMEOUT_MS, mayHaveLanded } from "../sync/target.js";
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
async function takeOut(ctx: ToolContext, uuid: string, id: string, last: SdkSettings, history_name: string): Promise<{ read_back: SdkSettings; left?: string }> {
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
    return { read_back, left: toToolError(err).message };
  }
}

/** A table Lightroom did not take, put back from the snapshot; the settings after, and `left`: why it may not be back. */
async function putBack(ctx: ToolContext, uuid: string, snapshot_id: string, before: SdkSettings, last: SdkSettings): Promise<{ read_back: SdkSettings; left?: string }> {
  try {
    const { read_back } = await ctx.deps.client.request("apply_snapshot", { photo_uuid: uuid, snapshot_id, restore_view: true, put_back: true }, timeout);
    const problems = verifyTable(readTable(before), read_back);
    return problems.length > 0 ? { read_back, left: problems.join("; ") } : { read_back };
  } catch (err) {
    return { read_back: last, left: toToolError(err).message };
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
    checkNewerSliders(client.hello(), args.sliders); // issue #426: Glow
    await checkPhoto(ctx, uuid, before);
    const snapshot = { id: (await client.request("create_snapshot", { photo_uuid: uuid, name: snapshotName }, timeout)).snapshot_id, name: snapshotName };
    const history_name = `AVG mask batch ${snapshotName.slice(-6)} ${args.kind}`;
    // The table is written whole: planned from a read made now, so a mask changed since `before` is not written over.
    const now = (await client.request("get_settings", { photo_uuid: uuid })).settings;
    const plan = applyOp(readTable(now), op);
    const { id, name, kind, sliders } = plan.after ?? { id: plan.id, name: "", kind: plan.kind, sliders: {} };
    const byHandNow = `the snapshot "${snapshot.name}" puts the photo back`;
    let written: SdkSettings;
    try {
      written = (await client.request("apply_settings", { photo_uuid: uuid, settings: tableSettings(plan.entries, false), history_name }, timeout)).read_back;
    } catch (err) {
      if (!mayHaveLanded(err)) throw err;
      const e = toToolError(err);
      throw new ToolError(e.code, `${e.message} Lightroom may still write "${history_name}" to this photo; ${byHandNow}.`, e.recoverable);
    }
    const answer = (status: string, read_back: SdkSettings, extra: Record<string, unknown> = {}) => ({ uuid, status, snapshot, history_name, read_back, ms: Math.round(performance.now() - t0), ...extra });
    const problems = verifyTable(plan.entries, written);
    if (problems.length > 0) {
      const why = `Lightroom did not take the mask as written (${problems.join("; ")})`;
      const back = await putBack(ctx, uuid, snapshot.id, now, written);
      if (!back.left) return answer("not_taken", back.read_back, { reason: `${why}, so the photo was put back from the snapshot` });
      stopped = true;
      return answer("failed", back.read_back, { mask: { id, name, kind, sliders }, reason: `${why}, and putting the photo back failed (${back.left}), so the mask may still be on it: ${byHandNow}` });
    }
    const wait = Math.max(timings.computeMs ?? MIN_WAIT_MS, (start ?? budget.now()) + budget.ms - budget.now());
    const u = await computeWithin(client, { id, t: { uuid } }, wait, timings);
    if (u.kind === "computed") return answer("created", u.sdk, { mask: { id, name, kind, sliders }, computed_ms: u.computed_ms });
    if (u.kind === "unsent") {
      stopped = true;
      return answer("failed", written, { mask: { id, name, kind, sliders }, reason: `The mask was written but Lightroom was never asked to compute it (${u.why}). It is still on the photo; ${byHandNow}` });
    }
    if (u.kind === "stuck") {
      stopped = true;
      const byHand = `The mask is on the photo and nothing more was written to it. Once Lightroom has finished, the snapshot puts the photo back`;
      return u.failed
        ? answer("failed", written, { mask: { id, name, kind, sliders }, reason: `${u.why}. ${byHand}; the user should save their work and restart Lightroom first` })
        : answer("pending", written, { mask: { id, name, kind, sliders }, reason: `Lightroom has not finished this mask (${u.why}). ${byHand}; lr_get_preview shows whether it is there. Do not run this photo again: that adds a second mask` });
    }
    const out = await takeOut(ctx, uuid, id, written, `${history_name} revert`);
    const why = u.kind === "not_found" ? `Lightroom found no ${KIND_LABELS[args.kind]} in this photo (its ErrorReason ${u.reason})` : u.why;
    if (out.left) {
      stopped = true; // what refused this write (an alert holding the write gate, say) would meet the next photo too [inference]
      return answer("failed", out.read_back, { mask: { id, name, kind, sliders }, reason: `${why}; taking the mask out again failed (${out.left}), so it may still be on the photo: ${byHandNow}` });
    }
    return answer(u.kind === "not_found" ? "nothing_found" : "failed", out.read_back, { reason: `${why}; the mask was taken out again` });
  }, need);
}
