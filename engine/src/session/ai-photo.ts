// The AI update of one photo outside a session (lr_update_ai_settings, issue #309): update_ai_settings, then the
// table and the write-gate probe read until every AI mask listed shows Lightroom's answer, or `timeUp`. The parts of
// the session's wait (ai-update.ts) that need no Session: the request, the probe's verdict (ai-verdict.ts judge) and
// the reads. Nothing is written to the photo here but the update. The plugin refuses every write to it while a mask
// has no result, and while this update runs (Pending.lua, D16 and `hold`).
// An out-of-date mask already has a digest, so a digest alone does not show the update ran: the verdict is taken from
// a read started settleMs after a probe reads this update "done" with the gate free, and says "updated" only when a
// digest was added or changed. Whether Lightroom changes a digest when it recomputes a mask, and whether it still
// computes after updateAISettings returns for a mask that had one, is [unverified].

import { randomUUID } from "node:crypto";
import { BridgeError, type BridgeClient } from "../bridge/index.js";
import { toToolError } from "../mcp/errors.js";
import { aiDigests, aiError, computed, firstComponent, readTable, type SdkSettings } from "../params/index.js";
import { probe, requestAiUpdate } from "./ai-reads.js";
import { aiTimings, type AiTimings } from "./ai-timings.js";
import { judge, type Watch } from "./ai-verdict.js";

export type AiPhotoContext = { deps: { client: BridgeClient; aiTimings?: Partial<AiTimings> } };
/**
 * `sdk`: the last settings read. "unchanged": the masks read as before. "sent": the photo has no AI mask to read.
 * "not_found": a mask answered an ErrorReason (nothing to mask).
 */
export type AiPhotoResult = { status: "updated" | "unchanged" | "sent" | "not_found" | "failed" | "pending"; reason?: string; sdk?: SdkSettings };

const sleep = (t: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, t));
const LOST: AiPhotoResult = { status: "pending", reason: "The connection to Lightroom was lost after the update was sent: Lightroom may still be computing" };

/** What the table read after the update says about the masks `ids`, against the one read before it. */
function verdict(before: SdkSettings, sdk: SdkSettings, ids: readonly string[]): AiPhotoResult {
  if (ids.length === 0) return { status: "sent", reason: "Lightroom ran the update. The photo has no AI mask, so whether another AI edit changed is not seen here", sdk };
  const [was, entries] = [readTable(before), readTable(sdk)];
  let [gone, waiting, errored, same] = [0, 0, 0, 0];
  for (const id of ids) {
    const m = firstComponent(entries, id);
    const digests = aiDigests(entries, id);
    if (!m || !digests) gone++;
    else if (aiError(m) !== null) errored++;
    else if (!computed(m)) waiting++;
    else if (String(digests) === String(aiDigests(was, id))) same++;
  }
  if (gone > 0) return { status: "failed", reason: `${gone} AI mask(s) are no longer on the photo after the update; the snapshot has them`, sdk };
  if (waiting > 0) return { status: "failed", reason: `Lightroom's update is over and ${waiting} AI mask(s) show no result`, sdk };
  if (errored > 0) return { status: "not_found", reason: `${errored} AI mask(s) found nothing to mask on this photo`, sdk };
  if (same === ids.length) return { status: "unchanged", reason: "Lightroom finished, but the mask data reads the same as before: either it was already current or it was not recomputed", sdk };
  return { status: "updated", ...(same > 0 ? { reason: `${same} AI mask(s) read the same as before` } : {}), sdk };
}

/** `before`: the photo's settings before the update; `ids`: its AI masks (none is allowed). */
export async function updateAiOnPhoto(ctx: AiPhotoContext, uuid: string, before: SdkSettings, ids: readonly string[], timeUp: () => boolean): Promise<AiPhotoResult> {
  const T = aiTimings(ctx);
  const token = randomUUID();
  try {
    const res = await requestAiUpdate(ctx, uuid, ids, token, T.replyMs, true);
    if (res.state === "failed" || res.state === "abandoned") return { status: "failed", reason: `Lightroom's AI update ${res.state}` };
  } catch (err) {
    if (err instanceof BridgeError && err.code === "not_connected") throw err; // never sent
    const { code } = toToolError(err);
    if (code === "BRIDGE_DISCONNECTED") return LOST;
    if (code !== "BRIDGE_TIMEOUT") throw err; // a dialog may hold the answer (Masks.lua): watch the table
  }
  try {
    return await watchUpdate(ctx, uuid, before, ids, token, timeUp);
  } catch (err) {
    if (toToolError(err).code !== "BRIDGE_DISCONNECTED") throw err;
    return LOST;
  }
}

async function watchUpdate(ctx: AiPhotoContext, uuid: string, before: SdkSettings, ids: readonly string[], token: string, timeUp: () => boolean): Promise<AiPhotoResult> {
  const T = aiTimings(ctx);
  const w: Watch = { dialogAt: null, probed: -Infinity, settledAt: null, state: null, answered: performance.now(), toldAt: 0 };
  let sdk: SdkSettings | undefined;
  for (let wait = T.pollMs; ; wait = Math.min(wait * 2, T.pollMaxMs)) {
    const now = performance.now();
    if (w.settledAt === null && now - w.probed >= T.probeEveryMs) {
      w.probed = now;
      const judged = judge(await probe(ctx, T), { id: ids[0] ?? "", t: { uuid } }, w, now, token);
      if (judged && "why" in judged) return { status: "failed", reason: judged.why, ...(sdk ? { sdk } : {}) };
    }
    const readAt = performance.now();
    let fresh: SdkSettings | undefined;
    try {
      sdk = fresh = (await ctx.deps.client.request("get_settings", { photo_uuid: uuid })).settings;
    } catch (err) {
      if (toToolError(err).code !== "BRIDGE_TIMEOUT") throw err;
    }
    if (fresh && w.settledAt !== null && readAt - w.settledAt >= T.settleMs) return verdict(before, fresh, ids);
    if (timeUp()) return { status: "pending", reason: "Lightroom is still computing: writes to this photo are refused while its update runs or an AI mask has no result", ...(sdk ? { sdk } : {}) };
    await sleep(wait);
  }
}
