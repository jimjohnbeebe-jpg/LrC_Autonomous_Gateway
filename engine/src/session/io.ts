// What every session operation shares: the bridge calls for a session photo (read, write, render),
// the log writes, and the pieces of a tool result. Each call names its photo, the target `t`: the
// master in Converge mode, a copy in Variants mode (targets.ts selects it first).
// Every write and every export of a session goes through write() and render() here (the guardrail's
// corrections and undo, the probe's writes and put-back included), so these are where an Abort from
// the HUD stops the running operation (PHASE5_PLAN decision 3) and where the HUD hears "applying" and
// "acquiring preview" (row 5) [handle: tests\hud-abort.test.ts "stops a step before its next write"].

import { BridgeError } from "../bridge/index.js";
import type { PassEntry } from "../log/index.js";
import { ToolError, readbackError, toToolError } from "../mcp/errors.js";
import type { Metrics } from "../metrics/index.js";
import { KIND_LABELS, differingSettings, tableSettings, verifyTable, type CanonicalValue, type Correction, type FromSdkResult, type SdkSettings } from "../params/index.js";
import { composite } from "../preview/index.js";
import { settlePending } from "./ai-update.js";
import { hdrNote, regionsFromHere } from "./hdr.js";
import { followGeometry, regionsOf } from "./patches.js";
import { WRITE_TIMEOUT_MS, type Rendered, type ReturnImage, type Session, type SessionContext, type Target } from "./types.js";
import { noticeDuringWrite, noticeMoves } from "./user-moves.js";

export const ms = (since: number): number => Math.round((performance.now() - since) * 10) / 10;
export const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A photo of the session as a result names it: "copy A" or the master's file name. */
export function photoName(t: Target): string {
  return t.id === "master" ? `"${t.filename ?? t.uuid}"` : `copy ${t.id} ("${t.copy_name ?? t.uuid}")`;
}

/** Run a bridge call for a session photo; a changed selection keeps the session open (PRD 6.13). */
export async function bridge<T>(s: Session, t: Target, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const error = toToolError(err);
    if (error.code !== "TARGET_CHANGED") throw error;
    const again = s.mode === "variants" ? "Repeat the call: it selects that photo first" : "Select that photo again, then repeat the call";
    throw new ToolError(
      "TARGET_CHANGED",
      `The photo selected in Lightroom is not this session's ${photoName(t)}. Nothing was written. ${again}; the session is still open.`,
      true,
      { session_id: s.id, target: t.id, target_uuid: t.uuid },
    );
  }
}

export async function read(ctx: SessionContext, s: Session, t: Target): Promise<FromSdkResult> {
  return (await readSdk(ctx, s, t)).view;
}

/** The photo's settings as Lightroom gives them (the mask table included), and their canonical view. */
export async function readSdk(ctx: SessionContext, s: Session, t: Target): Promise<{ sdk: SdkSettings; view: FromSdkResult }> {
  const res = await bridge(s, t, () => ctx.deps.client.request("get_settings", { target_uuid: t.uuid }));
  const view = ctx.deps.map.fromSdk(res.settings);
  noticeMoves(s, t, view.settings, ctx.now(), t.hdr !== view.hdr);
  t.hdr = view.hdr; // HDR edit mode is a switch the user may flip between steps: the next write follows the photo
  return { sdk: res.settings, view };
}

/**
 * The error for a session the user is aborting from the HUD or the menu: the running operation stops
 * here, and the session's queue puts the photo back next (session\hud-actions.ts). With an AI mask that has no result (an
 * Abort during its wait, issue #181) the photo goes back only if the result shows now, else the edit is abandoned (abandon.ts).
 */
export function abortError(s: Session): ToolError {
  const a = s.abort;
  const ai = s.aiPending;
  const from = a?.source === "menu" ? "the Abort Session menu item" : "the HUD";
  const next =
    a?.state === "failed"
      ? " Putting the photo back failed: end the session with lr_end_session outcome \"revert\"."
      : ai
        ? ` Lightroom's AI ${KIND_LABELS[ai.job.kind]} mask had no result, so the wait for it ended. The session ends now: the photo is put back as it was before the session only if Lightroom's result has shown; otherwise it is NOT put back, it keeps the session's edits, and the snapshot "${s.snapshot.name}" puts it back (Develop > Snapshots) once the mask's shape shows in Lightroom, which may still be computing it (or after a Lightroom restart). Do not call lr_create_mask again for this session.`
        : " The engine is putting the photo back as it was before the session.";
  return new ToolError("SESSION_ENDED", `The user aborted session ${s.id} from ${from}; nothing more is written.${next} Start a new session only if the user asks.`, false, {
    session_id: s.id,
    outcome: "aborted",
    source: a?.source ?? "hud",
    state: a?.state === "failed" ? "revert_failed" : ai ? "ending" : "reverting",
    ...(ai ? { ai_mask: { kind: ai.kind, since: ai.since }, snapshot: s.snapshot.name } : {}),
  });
}

/** Before a write or an export: refused once the user has aborted the session. */
export function checkAbort(s: Session): void {
  if (s.abort) throw abortError(s);
}

/**
 * A write the plugin got but did not answer (the bridge dropped, or no answer in time) may have been
 * applied: say so, so the call's error does not read as "nothing was written" (the classification of
 * PHASE4_PLAN rows 8-10). The session reads the photo before its next step (step.ts, fresh()).
 */
function maybeWritten(err: unknown, historyName: string): unknown {
  if (!(err instanceof BridgeError) || (err.code !== "disconnected" && err.code !== "timeout")) return err;
  const e = toToolError(err);
  return new ToolError(e.code, `${e.message}. "${historyName}" was sent and may have been written; the next lr_step reads the photo first.`, e.recoverable, {
    maybe_written: true,
    history_name: historyName,
  });
}

/**
 * Write canonical values as one History step and check the read-back (Phase 0, P-12). `putBack`: the
 * values are ones the photo held before (a probe's or a pass's revert), which plugin 0.19.0 lets
 * through to a photo whose original went missing meanwhile (Greptile, PR #101). `companions`: SDK values
 * written over the canonical values' own, a revert's (params companionsBack, guardrail.ts settingsBack).
 */
export async function write(ctx: SessionContext, s: Session, t: Target, values: Record<string, CanonicalValue>, historyName: string, options: { putBack?: boolean; companions?: SdkSettings } = {}): Promise<FromSdkResult> {
  const { client, map } = ctx.deps;
  const sdk = { ...map.toSdk(values, { processVersion: t.process_version, pipeline: t.pipeline, hdr: t.hdr }), ...options.companions };
  const readBack = await writeSdk(ctx, s, t, sdk, historyName, options.putBack === true);
  const error = readbackError(map, sdk, readBack, historyName, client.hello()); // WRITE_NOT_TAKEN or FEATURE_UNAVAILABLE
  if (error) throw error;
  return map.fromSdk(readBack);
}

/**
 * Write the whole mask table as one History step and check it read back (params\mask-table.ts
 * verifyTable: every correction written there with its fields, matched by id). `emptyOk`: params\mask-ops.ts
 * tableSettings. `putBack`: this undoes the pass's own change, as write()'s (issue #403: a lock set meanwhile does not stop it). Returns the read-back.
 * Automaat's #343 (a slider moved through LrDevelopController.setValue is saved about 2 s later and overwrites a
 * mask table written meanwhile, after its read-back passed [upstream claim: `git show 9085a71`, LrC 15.6]) does not
 * reach this path through an engine slider: local sliders go into the table itself. Mask curves and color grading do
 * go through setValue (MaskControl.lua, which waits for the settings to change before it answers), and a later table
 * write may follow (lr_create_mask's grade take-out); whether that wait is enough is [unverified]. A slider the user drags in Lightroom just before a
 * pass could still be saved over it; `npm run masks:verify` does not test that [unverified].
 */
export async function writeTable(ctx: SessionContext, s: Session, t: Target, entries: readonly Correction[], historyName: string, emptyOk: boolean, putBack = false): Promise<SdkSettings> {
  const readBack = await writeSdk(ctx, s, t, tableSettings(entries, emptyOk), historyName, putBack);
  const problems = verifyTable(entries, readBack);
  if (problems.length > 0) throw new ToolError("WRITE_NOT_TAKEN", `Lightroom did not take the mask table as written in "${historyName}": ${problems.join("; ")}.`, false, { history_name: historyName, problems });
  return readBack;
}

/** Write an SDK table as one History step and return the read-back for the caller to check. */
export async function writeSdk(ctx: SessionContext, s: Session, t: Target, sdk: SdkSettings, historyName: string, putBack = false): Promise<SdkSettings> {
  checkAbort(s);
  await settlePending(ctx, s); // refused while Lightroom has not answered an AI mask update (ai-update.ts, D16)
  ctx.deps.hud?.stage(s, "applying");
  const res = await bridge(s, t, () =>
    ctx.deps.client
      .request("apply_settings", { target_uuid: t.uuid, settings: sdk, history_name: historyName, ...(putBack ? { put_back: true } : {}) }, { timeoutMs: WRITE_TIMEOUT_MS })
      .catch((err: unknown) => {
        if (t.known !== null) t.known = "unread"; // it may have been written: the next read is no move of the user's
        return Promise.reject(maybeWritten(err, historyName));
      }),
  );
  noticeDuringWrite(s, t, sdk, ctx.deps.map.fromSdk(res.read_back), ctx.deps.map, ctx.now());
  return res.read_back;
}

/**
 * Render a session photo, measuring the session's regions. `view` is what the render shows (the last
 * read-back: its settings and mask table). `keep: false` leaves the photo's last render alone (probes).
 */
export async function render(ctx: SessionContext, s: Session, t: Target, view: Pick<FromSdkResult, "settings" | "masks">, options: { keep?: boolean; longEdge?: number } = {}): Promise<Rendered> {
  checkAbort(s);
  await settlePending(ctx, s);
  const longEdge = options.longEdge ?? s.longEdge;
  ctx.deps.hud?.stage(s, "acquiring_preview");
  const preview = await bridge(s, t, () =>
    ctx.deps.render({
      longEdge,
      quality: s.quality,
      targetUuid: t.uuid,
      regions: regionsOf(s.regions, t),
      measureEdge: s.measureEdge,
    }),
  );
  // The export's metrics are measured with it (preview\service.ts); this stage covers the checks on them.
  ctx.deps.hud?.stage(s, "metrics");
  const rendered: Rendered = {
    metrics: preview.metrics,
    jpeg: preview.jpeg,
    hash: preview.sha256,
    width: preview.width,
    height: preview.height,
    timings: preview.timings,
    settings: view.settings,
    masks: view.masks.fingerprint,
    longEdge,
    hdr: t.hdr,
    preview,
  };
  if (options.keep === false) return rendered;
  const switched = t.last !== null && t.last.hdr !== rendered.hdr;
  t.last = await followGeometry(s.regions, t, t.last, rendered);
  if (switched) regionsFromHere(s.regions, t.id, t.last.metrics);
  return t.last;
}

/**
 * The photo's last render, rendered again first when it no longer stands for the photo as the
 * session measures it (Greptile, PR #23):
 *   - its settings or its mask table are not the photo's now (an edit in Lightroom between calls, or
 *     a render after a write failed);
 *   - HDR was turned on or off since (hdr.ts, issue #360);
 *   - it is at another size than the session's (lr_get_preview with another long_edge), since
 *     resizing averages pixels and so moves the clipping counts [inference].
 * The guardrails, deltas and convergence then compare like with like [handle: tests\session-step.test.ts
 * "renders again before a step when the photo was edited in Lightroom since the last render",
 * tests\session-probe.test.ts "renders at the session's size again before a step that follows a
 * preview at another size"].
 */
export async function fresh(ctx: SessionContext, s: Session, t: Target, view: FromSdkResult): Promise<{ last: Rendered; refreshed: boolean; hdr_switched: boolean }> {
  const last = t.last;
  const hdr_switched = last !== null && last.hdr !== view.hdr;
  const current = last !== null && !hdr_switched && last.longEdge === s.longEdge && last.masks === view.masks.fingerprint && differingSettings(last.settings, view.settings).length === 0;
  return { last: current ? last : await render(ctx, s, t, view), refreshed: !current, hdr_switched };
}

/** "AVG <id> pass n/N" (PRD FR-4.4); a copy's steps name the copy, "AVG <id> A pass n/N" [inference: the letter is this engine's addition]. */
export function historyName(s: Session, t: Target, n: number, suffix?: string): string {
  const photo = t.id === "master" ? "" : ` ${t.id}`;
  return `AVG ${s.short}${photo} pass ${n}/${s.maxPasses}${suffix ? ` ${suffix}` : ""}`;
}

export async function image(s: Session, mode: ReturnImage, before: Rendered, after: Rendered, beforeLabel: string, afterLabel: string): Promise<Buffer | null> {
  if (mode === "none") return null;
  if (mode === "after") return after.jpeg;
  const out = await composite(
    [
      { image: before.jpeg, label: beforeLabel },
      { image: after.jpeg, label: afterLabel },
    ],
    { longEdge: s.longEdge, quality: s.quality },
  );
  return out.jpeg;
}

export function describe(r: Rendered): Record<string, unknown> {
  // measure_long_edge (issue #168): the metrics count the pixels of a larger export than the image sent.
  const measured = r.preview.measured_long_edge > Math.max(r.width, r.height) ? { measured_long_edge: r.preview.measured_long_edge } : {};
  return { preview_source: "export", preview_hash: r.hash, width: r.width, height: r.height, ...measured, ...hdrNote(r.hdr) };
}

export function brief(m: Metrics): Record<string, number> {
  return { luma_mean: m.luma_mean, clip_high_pct: m.clip_high_pct, clip_low_pct: m.clip_low_pct };
}

export function recordPass(s: Session, entry: PassEntry): void {
  s.log.passes.push(entry);
  const last = [s.master, ...s.variants].find((t) => t.id === entry.target)?.last;
  if (last?.hash === entry.preview_hash) s.renders.keep(entry.target, entry.n, last); // renders.ts, issue #407
  const t = [s.master, ...s.variants].find((x) => x.id === entry.target);
  if (t) t.known ??= entry.settings_after; // from pass 0 on, a change the engine did not make is the user's (user-moves.ts)
  saveLog(s);
}

/** The log of a session an Abort (or the engine's put-back, ai-masks.ts) did not end after all: open again, with the revert tried kept. Moved from hud-actions.ts. */
export function reopenLog(s: Session): void {
  s.log.outcome = null;
  s.log.ended = null;
  s.log.final_settings = null;
  delete s.log.ended_by;
  saveLog(s);
}

export function saveLog(s: Session): void {
  s.log.regions = s.regions.map((r) => ({ ...r, box: { ...r.box }, baselines: { ...r.baselines }, patches: { ...r.patches } }));
  s.files.writeLog(s.log);
}

/** Record a failure in the open session's log and return the error to throw, naming the session. */
export function failed(ctx: SessionContext, s: Session, stage: string, err: unknown): ToolError {
  const error = toToolError(err, ctx.deps.client.hello());
  if (error.code === "SESSION_ENDED") {
    // Not a failure: the user's Abort stopped this operation; the log's ended_by names it.
    if (s.abort) s.abort.interrupted ??= stage;
    return error;
  }
  // An AI mask wait that ended without a result (ai-update.ts): what it saw goes on this entry, once (issue #123); after the
  // user's Abort it goes on the abandon's own entry instead (abandon.ts; review of #181).
  const trace = s.abort ? null : s.aiTrace;
  s.log.failures.push({ at: ctx.now().toISOString(), stage, error: error.body(), ...(trace ? { ai_trace: trace } : {}) });
  if (trace) s.aiTrace = null;
  try {
    saveLog(s);
  } catch {
    // the error being reported matters more than the log write
  }
  if (s.endedByEngine) return error; // the engine ended the session (ai-masks.ts autoRevert): its message says so
  // The user's Abort ends a session whose AI mask has no result (hud-actions.ts finishAbort): not "still open" (review of #181).
  if (s.abort && s.aiPending) return abortError(s);
  const details = typeof error.details === "object" && error.details !== null ? error.details : {};
  const back = s.mode === "variants" ? "puts the master back (the copies stay in the catalog)" : "puts the photo back";
  // An AI update without a result (ai-update.ts, D16): no revert either until it shows, or until Lightroom restarts.
  const open = s.aiPending
    ? `session ${s.id} is still open; Lightroom has not finished the AI mask, so nothing is written until its result shows, or until Lightroom restarts and the engine puts the photo back by itself`
    : `session ${s.id} is still open; lr_end_session with outcome "revert" ${back}`;
  return new ToolError(error.code, `${error.message} (${open}.)`, error.recoverable, {
    ...details,
    session_id: s.id,
  });
}
