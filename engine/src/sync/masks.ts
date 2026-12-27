// lr_sync_series `masks` (GitHub issues #274, #347): the source photo's masks onto each target. A recipe carries no
// masks, so they are read from the source photo as it is now. A target gets them in the same write as its settings;
// with an AI mask among them that write is catalog:applyDevelopSettings with AI updates on (plugin Develop.lua
// applySettingsAi), which recomputed a Sky mask for each target; written without the updates, a target kept the
// source photo's mask [handle: docs\reports\phase11\BATCH-347.md "Observed", question 1]. One target per call:
// one locked photo makes Lightroom refuse a whole batch (question 5), and each target keeps its own snapshot,
// checks and read-back. The write replaces every mask of the target, so a target that has masks is skipped
// (HAS_MASKS) unless `masks` is "replace" [stated: Jim, 2026-12-27, option 1 of the push].

import { ToolError, toToolError } from "../mcp/errors.js";
import { carriedMasks, correctionIds, maskAnswers, readTable, tableSettings, type SdkSettings } from "../params/index.js";
import type { ResolvedSource } from "./source.js";
import type { MaskMode, SourceMasks, SyncDeps, SyncRun, TargetMasks } from "./types.js";

/** An AI update may first load a model: as long as a session waits for a mask (session\ai-timings.ts computeMs). */
export const AI_WRITE_TIMEOUT_MS = 300_000;
/** The digests followed the batch write by 12-126 ms [handle: BATCH-347\run2_batch_probe.json waited_for_digest_ms]; past this a mask is reported as without a result. */
const ANSWER_MS = 10_000;
const POLL_MS = 250;

/** The plugin and this Lightroom can write AI masks: an empty write is refused as bad_request once both can, before any photo is looked at. */
async function requireAiWrite(deps: SyncDeps): Promise<void> {
  try {
    await deps.client.request("apply_settings_ai", { settings: {}, history_name: "AVG sync" });
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === "bad_request") return;
    if (code === "unknown_command") throw new ToolError("PLUGIN_TOO_OLD", "Copying AI masks needs a newer LrC-AVG plugin than the one Lightroom runs. Update the plugin and restart Lightroom. Nothing was written.", false);
    throw toToolError(err);
  }
}

/** The source photo's masks that can go onto other photos; refused before anything is written when there are none. */
export async function sourceMasks(deps: SyncDeps, source: ResolvedSource, mode: MaskMode): Promise<SourceMasks> {
  if (!source.photo) throw new ToolError("INVALID_ARGUMENTS", "masks needs a source photo to copy them from (a session or a recipe); bare settings have none. Nothing was written.", false);
  const now = readTable((await deps.client.request("get_settings", { photo_uuid: source.photo.uuid })).settings);
  const carried = carriedMasks(now);
  if (carried.entries.length === 0) {
    const why = now.length === 0 ? "it has none now" : carried.left.map((l) => `${l.name}: ${l.reason}`).join("; ");
    throw new ToolError("NO_MASKS_TO_COPY", `No mask of the source photo can be copied (${why}). Sync without masks to copy the settings only. Nothing was written.`, false, { left_out: carried.left });
  }
  if (carried.ai) await requireAiWrite(deps);
  const note = now.length === source.masks ? {} : { note: `the source photo had ${source.masks} mask(s) when its session ended and has ${now.length} now: those it has now are copied` };
  return { ...carried, mode, ...note };
}

/** Refuses a target that has masks of its own, unless they are to be replaced. */
export function requireNoMasks(run: SyncRun, target: SdkSettings, filename: string | null, uuid: string): void {
  if (!run.masks || run.masks.mode === "replace") return;
  const own = readTable(target).length;
  if (own === 0) return;
  throw new ToolError("HAS_MASKS", `${filename ?? uuid} already has ${own} mask(s), and copying masks would replace them. Nothing was written to this photo. With the user's yes, call again for it with masks "replace".`, false, { filename });
}

/**
 * Waits for Lightroom's answer to every mask written, then takes out those it could not make: such a mask is not
 * left on the photo, as a session takes it out (session\ai-update.ts). `write` writes the remaining table.
 */
export async function settleMasks(run: SyncRun, uuid: string, readBack: SdkSettings, write: (table: Record<string, unknown>) => Promise<SdkSettings>): Promise<TargetMasks> {
  const start = performance.now();
  let entries = readTable(readBack);
  while (maskAnswers(entries).some((a) => a.state === "waiting") && performance.now() - start < (run.deps.maskAnswerMs ?? ANSWER_MS)) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    entries = readTable((await run.deps.client.request("get_settings", { photo_uuid: uuid })).settings);
  }
  const answers = maskAnswers(entries);
  const none = new Set(answers.filter((a) => a.state === "nothing").map((a) => a.id));
  if (none.size > 0) {
    const ids = correctionIds(entries);
    const left = correctionIds(readTable(await write(tableSettings(entries.filter((_, i) => !none.has(ids[i] as string)), true))));
    if (left.some((id) => none.has(id))) throw new ToolError("WRITE_NOT_TAKEN", "Lightroom found nothing for a copied mask on this photo and did not take the mask out again.", false);
  }
  return {
    copied: answers.filter((a) => a.state === "made").map((a) => a.name),
    not_made: answers.filter((a) => a.state !== "made").map((a) => ({
      name: a.name,
      reason: a.state === "nothing" ? "Lightroom found nothing for this mask on this photo, so it was taken out again" : "Lightroom gave no result for this mask in time: it is on the photo, look at it in Develop",
    })),
  };
}
