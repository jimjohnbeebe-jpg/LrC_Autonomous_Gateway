// One target of lr_sync_series: identify it, snapshot it, write the copied settings as one History
// step and read them back (Phase 0, P-12), then with adaptive exposure search for its exposure
// (exposure.ts). Every command names the photo with `photo_uuid`, so the selection in Lightroom is
// not touched (plugin 0.4.0, plugin\LrC-AVG.lrplugin\Develop.lua target()): S7 wrote to and exported
// a virtual copy found by uuid without selecting it [handle: docs\reports\phase4\S7.md Verdict 4];
// an original is [unverified] until PHASE4_PLAN row 10. Against the Lightroom sim [handle:
// tests\sync.test.ts "writes to photos by uuid and leaves the selection alone"].

import { BridgeError } from "../bridge/index.js";
import { ToolError, originalMissing, readbackError, requireSettings, toToolError } from "../mcp/errors.js";
import { differingSettings, tableSettings, verifyTable, writeContext, type CanonicalValue, type FromSdkResult, type SdkSettings } from "../params/index.js";
import type { RenderedPreview } from "../preview/index.js";
import { roundForSlider } from "../session/rules.js";
import { solveExposure } from "./exposure.js";
import { heldBack } from "./hold-back.js";
import { AI_WRITE_TIMEOUT_MS, requireNoMasks, settleMasks } from "./masks.js";
import { splitTransferable } from "./transfer.js";
import type { SyncRun, TargetMasks, TargetResult } from "./types.js";

/**
 * A write with its read-back took ~0.39 s in Phase 2 [handle: docs\reports\phase2\PHASE2.md:240]; the
 * plugin's write gate waits up to 60 s for the catalog (plugin\LrC-AVG.lrplugin\Gate.lua): 90 s, as session\types.ts.
 */
export const WRITE_TIMEOUT_MS = 90000;
/**
 * A command that got no answer (timeout, lost bridge) may still be carried out by Lightroom
 * [inference: on a timeout the engine only stops waiting and tells the plugin nothing
 * (engine\src\bridge\client.ts send(), the timer), and the plugin runs each command in its own task
 * (plugin\LrC-AVG.lrplugin\Sockets.lua:50)].
 */
export const UNANSWERED = new Set(["BRIDGE_TIMEOUT", "BRIDGE_DISCONNECTED"]);

/**
 * True for a command that never left the engine: the client refuses with `not_connected` before it
 * writes the line [handle: engine\src\bridge\client.ts request() and send(), the two `not_connected`
 * refusals]; every other refusal comes after the line was sent (Greptile, PR #35 round 2).
 */
function neverSent(err: unknown): boolean {
  return err instanceof BridgeError && err.code === "not_connected";
}

/** A command with no answer that may still have reached Lightroom. */
export const mayHaveLanded = (err: unknown): boolean => UNANSWERED.has(toToolError(err).code) && !neverSent(err);

type Photo = { uuid: string; filename: string | null; copy_name: string | null };
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

async function identify(run: SyncRun, uuid: string): Promise<Photo> {
  const photo = await run.deps.client.request("get_context", { photo_uuid: uuid });
  const found = { uuid, filename: text(photo["filename"]), copy_name: text(photo["copy_name"]) };
  if (photo["file_format"] === "VIDEO") throw new ToolError("VIDEO_NOT_SUPPORTED", `${found.filename ?? uuid} is a video; only photos are synced.`, false);
  const missing = originalMissing(photo); // skipped before its snapshot [stated: Jim, 2026-10-09, D2 A]
  if (missing) throw missing; // its details carry `filename` for the skipped entry (sync.ts syncAll)
  return found;
}

/**
 * Write SDK settings as one History step and return the read-back. The step's name joins `names`
 * once Lightroom answered, also when the read-back then shows a value it did not take. With no
 * answer, Lightroom may still make the step after the engine stopped waiting (Greptile, PR #35): the
 * error names it as `maybe_written` [handle: tests\sync.test.ts "stops when a write gets no answer
 * in time"].
 */
async function send(run: SyncRun, uuid: string, settings: Record<string, unknown>, historyName: string, names: string[], ai = false): Promise<SdkSettings> {
  let res;
  try {
    res = await run.deps.client.request(ai ? "apply_settings_ai" : "apply_settings", { photo_uuid: uuid, settings, history_name: historyName }, { timeoutMs: run.deps.writeTimeoutMs ?? (ai ? AI_WRITE_TIMEOUT_MS : WRITE_TIMEOUT_MS) });
  } catch (err) {
    const error = toToolError(err);
    if (!mayHaveLanded(err)) throw error;
    throw new ToolError(error.code, `${error.message} Lightroom may still write "${historyName}" to this photo.`, error.recoverable, { maybe_written: historyName });
  }
  names.push(historyName);
  return res.read_back;
}

type Target = Pick<FromSdkResult, "process_version" | "pipeline" | "hdr" | "grey">;

/** Write canonical values, with the source's masks when `masks` is set, and check that Lightroom took them. */
async function write(run: SyncRun, uuid: string, values: Record<string, CanonicalValue>, historyName: string, photo: Target, names: string[], masks: SyncRun["masks"] = null): Promise<{ view: FromSdkResult; raw: SdkSettings }> {
  const { client, map } = run.deps;
  const sdk = map.toSdk(values, writeContext(photo)); // checked against this photo's own pipeline: Lightroom checks writes only on the photo in Develop [handle: docs\reports\phase8\S10.md "Observed", "Run 1"]
  const raw = await send(run, uuid, masks ? { ...sdk, ...tableSettings(masks.entries, false) } : sdk, historyName, names, masks?.ai);
  const error = readbackError(map, sdk, raw, historyName, client.hello()); // WRITE_NOT_TAKEN or FEATURE_UNAVAILABLE
  if (error) throw error;
  const problems = masks ? verifyTable(masks.entries, raw) : [];
  if (problems.length > 0) throw new ToolError("WRITE_NOT_TAKEN", `Lightroom did not take the masks as written in "${historyName}": ${problems.join("; ")}.`, false, { history_name: historyName });
  return { view: map.fromSdk(raw), raw };
}

const render = (run: SyncRun, uuid: string): Promise<RenderedPreview> => run.deps.render({ longEdge: run.longEdge, quality: run.quality, photoUuid: uuid });

type Adapted = { view: FromSdkResult; exposure: NonNullable<TargetResult["exposure"]>; luma: NonNullable<TargetResult["luma"]>; render: RenderedPreview };

/** Adaptive exposure on one target, from its exposure as synced; the best try is left written. */
async function adapt(run: SyncRun, uuid: string, view: FromSdkResult, names: string[]): Promise<Adapted> {
  const goal = run.goal as NonNullable<SyncRun["goal"]>;
  const spec = run.deps.map.spec("exposure");
  const start = view.settings["exposure"];
  if (spec?.kind !== "number" || typeof start !== "number") throw new ToolError("INTERNAL_ERROR", "the photo's settings have no exposure to adapt", false);
  const renders = new Map<number, RenderedPreview>();
  const first = await render(run, uuid);
  renders.set(start, first);
  let current = view;
  const step = async (exposure: number): Promise<void> => {
    const name = `AVG sync ${run.short} exposure ${names.filter((n) => n.includes(" exposure ")).length + 1}`;
    current = (await write(run, uuid, { exposure }, name, view, names)).view;
  };
  const measure = async (exposure: number): Promise<number> => {
    await step(exposure);
    const r = await render(run, uuid);
    renders.set(exposure, r);
    return r.metrics.luma_mean;
  };
  const solved = await solveExposure({ exposure: start, luma: first.metrics.luma_mean }, goal.luma, measure, { min: spec.min, max: spec.max });
  const { best, trail } = solved;
  // A later try moved away from the goal: put the best one back (its render was taken at that value).
  if ((trail[trail.length - 1] as { exposure: number }).exposure !== best.exposure) await step(best.exposure);
  return {
    view: current,
    exposure: { start, final: best.exposure, offset: goal.exposure === null ? null : roundForSlider("exposure", best.exposure - goal.exposure) },
    luma: { goal: goal.luma, start: first.metrics.luma_mean, final: best.luma, renders: trail.length, met: solved.met, tries: trail },
    render: renders.get(best.exposure) as RenderedPreview,
  };
}

/** Take back what the shift for the camera's exposure overdid (hold-back.ts). A failed render leaves the shift. */
async function holdBack(run: SyncRun, uuid: string, view: FromSdkResult, names: string[]): Promise<{ view: FromSdkResult; exposure: NonNullable<TargetResult["exposure"]> } | null> {
  const start = view.settings["exposure"];
  if (!run.shifted || typeof start !== "number") return null;
  const seen = await render(run, uuid).catch((err: unknown) => {
    if (UNANSWERED.has(toToolError(err).code)) throw err;
    return null;
  });
  const final = seen ? heldBack(run.shifted.plain, start, seen.metrics.luma_mean, run.shifted.luma) : start;
  if (final === start) return null;
  return { view: (await write(run, uuid, { exposure: final }, `AVG sync ${run.short} exposure`, view, names)).view, exposure: { start, final, offset: null } };
}

/**
 * A failure once the target's snapshot was asked for: the error says what puts the photo back, and
 * its details the snapshot (or, with no answer, the name it may have), the History steps written and
 * `maybe_written`.
 */
function failedAfterSnapshot(err: unknown, photo: Photo, snapshotName: string, snapshot: { name: string; id: string } | null, names: string[], not_transferable: TargetResult["not_transferable"]): ToolError {
  const error = toToolError(err);
  const details = typeof error.details === "object" && error.details !== null ? error.details : {};
  const maybeSnapshot = !snapshot && mayHaveLanded(err);
  const undo = snapshot
    ? ` The snapshot "${snapshotName}" on this photo puts it back as it was.`
    : maybeSnapshot
      ? ` Lightroom may still make the snapshot "${snapshotName}" on this photo; nothing else was sent to it.`
      : " Nothing was written to this photo.";
  return new ToolError(error.code, `${error.message}${undo}`, error.recoverable, {
    ...details,
    filename: photo.filename,
    ...(snapshot ? { snapshot } : maybeSnapshot ? { snapshot_name: snapshotName } : {}),
    history_names: names,
    ...(not_transferable.length > 0 ? { not_transferable } : {}), // what was set aside before the failure, so the skipped entry says it too (Greptile, PR #105)
  });
}

/**
 * Sync one target. Before its snapshot: what the target's pipeline cannot take is set aside
 * (transfer.ts), a value it refuses skips the target, and a target with nothing left to write and no
 * exposure to adapt is skipped as NOTHING_TRANSFERABLE. A failure after its snapshot was asked for
 * is described by failedAfterSnapshot().
 */
export async function syncTarget(run: SyncRun, uuid: string): Promise<TargetResult> {
  const { client, map } = run.deps;
  const photo = await identify(run, uuid);
  const raw = (await client.request("get_settings", { photo_uuid: uuid })).settings;
  requireNoMasks(run, raw, photo.filename, uuid);
  const before = map.fromSdk(raw);
  const { writable, not_transferable } = splitTransferable(map, run.copied, run.sourcePipeline, before);
  requireSettings(Object.keys(writable), before.settings, client.hello()); // issue #348: skipped before its snapshot
  map.toSdk(writable, writeContext(before)); // a value this photo's pipeline refuses: skipped before its snapshot
  if (Object.keys(writable).length === 0 && !run.goal && !run.masks) {
    const groups = not_transferable.map((n) => `${n.group} (${n.names.join(", ")})`).join("; ");
    throw new ToolError("NOTHING_TRANSFERABLE", `Nothing of the source goes onto ${photo.filename ?? uuid}: ${groups}. Nothing was written to this photo.`, false, { filename: photo.filename, not_transferable });
  }
  const snapshotName = `AVG pre-sync ${run.short}`;
  let snapshot: { name: string; id: string } | null = null;
  const names: string[] = [];
  try {
    const kept = run.keepSnapshot ? (await client.request("list_snapshots", { photo_uuid: uuid })).snapshots.find((s) => s.name === snapshotName)?.id : undefined;
    const id = kept ?? (await client.request("create_snapshot", { photo_uuid: uuid, name: snapshotName }, { timeoutMs: run.deps.writeTimeoutMs ?? WRITE_TIMEOUT_MS })).snapshot_id;
    snapshot = { name: snapshotName, id };
    let now = before;
    let masks: TargetMasks | undefined;
    if (Object.keys(writable).length > 0 || run.masks) {
      const written = await write(run, uuid, writable, `AVG sync ${run.short}`, before, names, run.masks);
      now = written.view;
      if (run.masks) masks = await settleMasks(run, uuid, written.raw, (table) => send(run, uuid, table, `AVG sync ${run.short} masks`, names));
    }
    const adapted = run.goal ? await adapt(run, uuid, now, names) : null;
    const held = await holdBack(run, uuid, now, names);
    now = held?.view ?? adapted?.view ?? now;
    const changed = differingSettings(before.settings, now.settings);
    return { ...photo, pipeline: before.pipeline, snapshot, history_names: names, changed, not_transferable, ...(masks ? { masks } : {}), exposure: adapted?.exposure ?? held?.exposure ?? null, luma: adapted?.luma ?? null, render: adapted?.render ?? null };
  } catch (err) {
    throw failedAfterSnapshot(err, photo, snapshotName, snapshot, names, not_transferable);
  }
}
