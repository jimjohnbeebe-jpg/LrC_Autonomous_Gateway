// The AI update of one photo's masks outside a session (lr_update_ai_settings, issue #309): update_ai_settings,
// then the table and the write-gate probe read until every mask listed shows Lightroom's answer, or `timeUp`.
// The parts of the session's wait (ai-update.ts) that need no Session: the request, the probe's verdict
// (ai-verdict.ts judge) and the reads. Nothing is written to the photo here but the update; while a mask has no
// result the plugin refuses every write to it (Pending.lua, D16).
// An out-of-date mask still holds its old digest, so a digest alone does not show the update ran: the result
// counts only settleMs after a probe reads this update "done" with the gate free. Whether Lightroom replaces or
// clears a digest while it recomputes is [unverified].

import { randomUUID } from "node:crypto";
import { toToolError } from "../mcp/errors.js";
import { aiError, computed, firstComponent, readTable, type SdkSettings } from "../params/index.js";
import { probe, requestAiUpdate } from "./ai-reads.js";
import { aiTimings, type AiTimings } from "./ai-timings.js";
import { judge, type Watch } from "./ai-verdict.js";
import type { BridgeClient } from "../bridge/index.js";

export type AiPhotoContext = { deps: { client: BridgeClient; aiTimings?: Partial<AiTimings> } };
/** `sdk`: the last settings read. "not_found": a mask answered an ErrorReason (nothing to mask). */
export type AiPhotoResult = { status: "updated" | "not_found" | "failed" | "pending"; reason?: string; sdk?: SdkSettings };

const sleep = (t: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, t));

/** The masks of `ids` still without an answer, and those Lightroom answered with an ErrorReason. A mask removed meanwhile waits for nothing. */
function answers(sdk: SdkSettings, ids: readonly string[]): { waiting: string[]; errored: string[] } {
  const entries = readTable(sdk);
  const waiting: string[] = [];
  const errored: string[] = [];
  for (const id of ids) {
    const m = firstComponent(entries, id);
    if (!m) continue;
    if (aiError(m) !== null) errored.push(id);
    else if (!computed(m)) waiting.push(id);
  }
  return { waiting, errored };
}

export async function updateAiOnPhoto(ctx: AiPhotoContext, uuid: string, ids: readonly string[], timeUp: () => boolean): Promise<AiPhotoResult> {
  const T = aiTimings(ctx);
  const token = randomUUID();
  try {
    const res = await requestAiUpdate(ctx, uuid, ids, token, T.replyMs);
    if (res.state === "failed" || res.state === "abandoned") return { status: "failed", reason: `Lightroom's AI update ${res.state}` };
  } catch (err) {
    if (toToolError(err).code !== "BRIDGE_TIMEOUT") throw err; // a dialog may hold the answer (Masks.lua): watch the table
  }
  const w: Watch = { dialogAt: null, probed: -Infinity, settledAt: null, state: null, answered: performance.now(), toldAt: 0 };
  let sdk: SdkSettings | undefined;
  for (let wait = T.pollMs; ; wait = Math.min(wait * 2, T.pollMaxMs)) {
    const now = performance.now();
    if (w.settledAt === null && now - w.probed >= T.probeEveryMs) {
      w.probed = now;
      const judged = judge(await probe(ctx, T), { id: ids[0] ?? "", t: { uuid } }, w, now, token);
      if (judged && "why" in judged) return { status: "failed", reason: judged.why, ...(sdk ? { sdk } : {}) };
    }
    try {
      sdk = (await ctx.deps.client.request("get_settings", { photo_uuid: uuid })).settings;
    } catch (err) {
      if (toToolError(err).code !== "BRIDGE_TIMEOUT") throw err;
    }
    if (sdk && w.settledAt !== null && performance.now() - w.settledAt >= T.settleMs) {
      const { waiting, errored } = answers(sdk, ids);
      if (waiting.length > 0) return { status: "failed", reason: `Lightroom's update is over and ${waiting.length} AI mask(s) show no result`, sdk };
      return errored.length > 0 ? { status: "not_found", reason: `${errored.length} AI mask(s) found nothing to mask on this photo`, sdk } : { status: "updated", sdk };
    }
    if (timeUp()) return { status: "pending", reason: "Lightroom is still computing: nothing more is written to this photo until it shows a result", ...(sdk ? { sdk } : {}) };
    await sleep(wait);
  }
}
