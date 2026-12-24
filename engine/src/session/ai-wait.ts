// The wait for an AI mask outside a session (GitHub issue #309, lr_create_mask_batch): update_ai_settings, then the
// photo's mask table read until Lightroom answers, with the verdicts of the session's wait (ai-verdict.ts; what each
// rests on: ai-update.ts header). No HUD note, no Abort and no log trace, as there is no session; and the time is the
// caller's. A leaf file on purpose: arch-check fails any new import cycle.

import { randomUUID } from "node:crypto";
import { BridgeError, type BridgeClient } from "../bridge/index.js";
import { toToolError } from "../mcp/errors.js";
import { aiError, aiWatch, computed } from "../params/index.js";
import { look, probe, type JobRef } from "./ai-reads.js";
import { AI_TIMINGS, type AiTimings } from "./ai-timings.js";
import { ABANDONED, decide, judge, type Update, type Watch } from "./ai-verdict.js";

const sleep = (t: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, t));

/** The command never left the engine (client.ts `not_connected`), so Lightroom was not asked to compute anything. */
export type Unsent = { kind: "unsent"; why: string };

/** update_ai_settings; null once it is under way (or may be: no answer in time), else what ended it. */
async function send(client: BridgeClient, job: JobRef, token: string, T: AiTimings): Promise<Update | Unsent | null> {
  try {
    const res = await client.request("update_ai_settings", { photo_uuid: job.t.uuid, request_id: token, watch: aiWatch([job.id]) }, { timeoutMs: T.replyMs });
    if (res.state === "abandoned") return { kind: "dialog", why: ABANDONED, dialog_ms: 0 };
    return res.state === "failed" ? { kind: "failed", why: "Lightroom reported the update failed", fallback: false } : null;
  } catch (err) {
    const e = toToolError(err);
    if (err instanceof BridgeError && err.code === "not_connected") return { kind: "unsent", why: e.message };
    if (e.code === "BRIDGE_TIMEOUT") return null; // a dialog may hold the answer too: watch the table
    if (e.code === "BRIDGE_DISCONNECTED") throw err;
    return { kind: "failed", why: e.message, fallback: false };
  }
}

/**
 * Ask Lightroom to compute the entry `job.id` and wait at most `waitMs` for its answer. Never throws: a connection
 * lost after the command was sent leaves the update possibly under way, which is "stuck", as is no result in time;
 * one lost before it was sent is "unsent". After "stuck" the caller
 * writes nothing to the photo (D16); after every other verdict nothing computes on it.
 */
export async function computeWithin(client: BridgeClient, job: JobRef, waitMs: number, timings: Partial<AiTimings> = {}): Promise<Update | Unsent> {
  const T = { ...AI_TIMINGS, ...timings, computeMs: Infinity }; // the caller's time is checked here, not by decide
  const token = randomUUID();
  const t0 = performance.now();
  const w: Watch = { dialogAt: null, probed: 0, settledAt: null, state: null, answered: t0, toldAt: t0 };
  try {
    const ended = await send(client, job, token, T);
    if (ended) return ended;
    for (let wait = T.pollMs; ; wait = Math.min(wait * 2, T.pollMaxMs)) {
      const seen = await look({ deps: { client } }, job);
      if (seen && !seen.m) return { kind: "failed", why: "the mask is no longer on the photo (removed in Lightroom?)", fallback: false };
      const reason = seen?.m ? aiError(seen.m) : null;
      if (reason !== null) return { kind: "not_found", reason };
      const now = performance.now();
      if (seen?.m && computed(seen.m)) return { kind: "computed", sdk: seen.sdk, update_ms: 0, computed_ms: Math.round(now - t0) };
      const over = decide(w, T, t0, now, seen !== null);
      if (over) return over;
      if (now - t0 >= waitMs) return { kind: "stuck", why: `no result within ${Math.round((now - t0) / 1000)} s`, dialog_ms: 0 };
      if (now - t0 >= T.dialogAfterMs && w.settledAt === null && now - w.probed >= T.probeEveryMs) {
        w.probed = now;
        const judged = judge(await probe({ deps: { client } }, T), job, w, now, token);
        if (judged) return judged;
      }
      await sleep(wait);
    }
  } catch (err) {
    return { kind: "stuck", why: toToolError(err).message, dialog_ms: 0 };
  }
}
