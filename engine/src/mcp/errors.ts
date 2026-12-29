// Every failure reaches Claude as { code, message, recoverable } (PRD NFR-7), never as a stack.
// Codes follow MCP_TOOLS where it names one (BRIDGE_DISCONNECTED, NO_ACTIVE_PHOTO, TARGET_CHANGED,
// UNKNOWN_PARAMETER, OUT_OF_RANGE, LEGACY_PROCESS_VERSION, INTENT_NOT_FOUND); the others are the
// engine's own (Phase 2 and 3; NEWER_PROCESS_VERSION and FEATURE_UNAVAILABLE, Phase 6; PIPELINE_UNKNOWN
// and WRONG_PIPELINE, Phase 8; ORIGINAL_MISSING, fix/offline-original; PHOTO_LOCKED, issue #350, and
// AI_COMPUTE_PENDING are the plugin's own codes, passed through with its message by fromBridge).
// `recoverable` means the same call may work later without changing it (e.g. once Lightroom is back).

import { BridgeError } from "../bridge/index.js";
import { IntentError } from "../intents/index.js";
import { MaskError, PIPELINES, ParamError, UnknownCameraProfileError, absentFeature, lightroomLabel, sdkKeysOf, type ParamMap, type SdkSettings } from "../params/index.js";
import { PreviewError } from "../preview/index.js";

export type ToolErrorBody = { code: string; message: string; recoverable: boolean; details?: unknown };
/** The versions the plugin's hello names (bridge client hello()); null when not connected. */
export type LightroomVersions = { lrc_version?: string; plugin_version?: string } | null | undefined;

export class ToolError extends Error {
  readonly code: string;
  readonly recoverable: boolean;
  readonly details: unknown;

  constructor(code: string, message: string, recoverable: boolean, details?: unknown) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.recoverable = recoverable;
    this.details = details;
  }

  body(): ToolErrorBody {
    return {
      code: this.code,
      message: this.message,
      recoverable: this.recoverable,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

const NOT_CONNECTED = "Lightroom is not connected. Lightroom Classic must be open with the LrC-AVG plugin enabled (File > Plug-in Manager).";

/**
 * A feature this Lightroom or plugin does not have: the call stops there and says so plainly
 * ("<feature> is not available with Lightroom a.b / plugin x.y; <advice>"). Recoverable: the same
 * call works once the plugin or the engine supports the feature.
 */
export function featureUnavailable(feature: string, lightroom: LightroomVersions, advice: string, extra: Record<string, unknown> = {}): ToolError {
  const lrc = lightroom?.lrc_version;
  const plugin = lightroom?.plugin_version;
  const where = [lrc ? `Lightroom ${lrc}` : "", plugin ? `plugin ${plugin}` : ""].filter(Boolean).join(" / ") || "this Lightroom and plugin";
  return new ToolError("FEATURE_UNAVAILABLE", `${feature} is not available with ${where}; ${advice}`, true, {
    feature,
    ...(lrc ? { lrc_version: lrc } : {}),
    ...(plugin ? { plugin_version: plugin } : {}),
    ...extra,
  });
}

/**
 * Before a write (issue #348): FEATURE_UNAVAILABLE when `requested` names a setting of a newer Lightroom that the
 * photo's read settings do not hold (params\absent.ts; both sides canonical names, or both SDK keys).
 */
export function requireSettings(requested: Iterable<string>, present: Readonly<Record<string, unknown>>, lightroom: LightroomVersions): void {
  const feature = absentFeature(requested, present);
  if (feature) throw featureUnavailable(feature, lightroom, `${feature} needs Lightroom Classic 16 or later: this photo has no ${feature} setting. Nothing was written.`);
}

/** readbackError's last sentence when other keys were written; an lr_step undoes them and drops it (session\guardrail.ts undoRefused). */
export const OTHERS_WRITTEN = " The step's other values were written.";

/**
 * The error for a write whose read-back differs, or null when it took as sent (every write is read
 * back, Phase 0 P-12). A key written but missing from the read-back is one this Lightroom does not
 * report: FEATURE_UNAVAILABLE, naming its slider in Lightroom's words, so that a Lightroom that drops
 * a key does not read as a failed write [inference: no Lightroom version that drops one was observed].
 * A key read back with another value is WRITE_NOT_TAKEN, as before. The session write, lr_sync_series
 * and lr_set_settings all check here.
 */
export function readbackError(map: ParamMap, written: SdkSettings, readBack: SdkSettings, historyName: string, lightroom: LightroomVersions, extra: Record<string, unknown> = {}): ToolError | null {
  const mismatches = map.verifyReadback(written, readBack);
  if (mismatches.length === 0) return null;
  const details = { history_name: historyName, mismatches, ...extra };
  if (mismatches.some((m) => m.sdk_key in readBack)) {
    return new ToolError("WRITE_NOT_TAKEN", `Lightroom did not take ${mismatches.map((m) => m.sdk_key).join(", ")} as written in "${historyName}".`, false, details);
  }
  const label = (key: string): string => lightroomLabel(map.names().find((n) => PIPELINES.some((p) => [false, true].some((hdr) => sdkKeysOf(map, n, p, hdr).includes(key)))) ?? key);
  const sliders = [...new Set(mismatches.map((m) => label(m.sdk_key)))];
  const it = sliders.length > 1 ? "them" : "it";
  const others = Object.keys(written).length > mismatches.length ? OTHERS_WRITTEN : "";
  return featureUnavailable(sliders.join(", "), lightroom, `Lightroom did not report ${it} back after "${historyName}", so ${it} could not be checked. Leave ${it} out of later steps.${others}`, details);
}

/**
 * ORIGINAL_MISSING for a photo whose get_context says its original file is missing (`available` false,
 * plugin 0.19.0), else null; an older plugin sends no `available`. Callers check before any write: an
 * offline original took every write unchecked and exported nothing in S10 [handle:
 * docs\reports\phase8\S10.md "Consequences" item 8]. Refused with a smart preview too [stated: Jim,
 * 2026-10-09, "Go with recommendations", D1 A]. The plugin's own refusal of writes and exports
 * (Photos.lua missing) reaches here as original_missing, so the code is the same either way. The menu
 * item: Jim saw "Find all missing photos" under Library [stated: Jim, 2026-10-09]; its capitals are [inference].
 */
export function originalMissing(photo: { available?: boolean | undefined; filename?: unknown; path?: unknown; smart_preview?: boolean | undefined }): ToolError | null {
  if (photo.available !== false) return null;
  const filename = typeof photo.filename === "string" ? photo.filename : null;
  const path = typeof photo.path === "string" ? photo.path : null;
  const preview = photo.smart_preview ? " (its smart preview is not used for edits)" : "";
  return new ToolError(
    "ORIGINAL_MISSING",
    `The original file of ${filename ?? "this photo"} is missing${path ? ` (last known at ${path})` : ""}, so Lightroom cannot edit or export it${preview}. ` +
      "Nothing was written. Tell the user, and ask them to reconnect the file in Lightroom (Library > Find All Missing Photos), then try again.",
    true,
    { filename, path, smart_preview: photo.smart_preview ?? null },
  );
}

/**
 * Issue #350: of a batch's failures, the photos Lightroom had locked (PHOTO_LOCKED, the plugin's Pending.lua), which
 * refused before anything was written to them, so they are listed apart as not started. `json` goes into the answer.
 */
export function splitLocked<F extends { item: string; code: string }>(all: readonly F[]): { failed: F[]; locked: number; json: { locked?: string[]; locked_note?: string }; edit_protected: number } {
  const locked = all.filter((f) => f.code === "PHOTO_LOCKED").map((f) => f.item);
  return { failed: all.filter((f) => f.code !== "PHOTO_LOCKED"), locked: locked.length, json: lockedJson(locked), edit_protected: all.filter((f) => f.code === "EDIT_PROTECTED").length };
}

/** The one text of how a user unlocks a photo (issue #403): Locks.lua STEPS, held to it by tests\photo-locks.test.ts. */
export const UNLOCK_STEPS =
  "To unlock: in Lightroom's Library, select the photo. In the Metadata panel, choose LrC-AVG in the menu at the top left, then set AI edits to Allowed.";

/** Issue #403: the refusal of a photo the user or the AI locked, for the engine's own check; the plugin's says the same (Locks.lua refusal). */
export function editProtected(photo: { edit_protected?: boolean | undefined; filename?: unknown; copy_name?: unknown }): ToolError | null {
  if (photo.edit_protected !== true) return null;
  const copy = typeof photo.copy_name === "string" && photo.copy_name !== "" ? ` (${photo.copy_name})` : "";
  return new ToolError(
    "EDIT_PROTECTED",
    `${typeof photo.filename === "string" ? photo.filename : "This photo"}${copy} is locked against AI edits, so nothing was changed. The AI cannot unlock a photo: only the user can. ${UNLOCK_STEPS} ` +
      "To try another edit and keep this one as it is, edit a new virtual copy (lr_create_virtual_copies).",
    false,
  );
}

export function lockedJson(uuids: string[]): { locked?: string[]; locked_note?: string } {
  if (uuids.length === 0) return {};
  return { locked: uuids, locked_note: "Lightroom had these photos locked for a background operation, so nothing was written to their settings: call again for them once it has finished." };
}

function fromBridge(err: BridgeError, lightroom: LightroomVersions): ToolError {
  switch (err.code) {
    case "unknown_command":
      // A plugin older than this engine [handle: plugin\LrC-AVG.lrplugin\Dispatch.lua:79 answers unknown_command].
      return featureUnavailable(err.command ?? "This command", lightroom, "this LrC-AVG plugin does not know it. Update the plugin, then restart Lightroom so it loads it.");
    case "not_connected":
    case "disconnected":
    case "stopped":
    case "unauthorized":
      return new ToolError("BRIDGE_DISCONNECTED", `${NOT_CONNECTED} (${err.message})`, true);
    case "timeout":
      return new ToolError("BRIDGE_TIMEOUT", `Lightroom did not answer in time: ${err.message}`, true);
    case "no_target_photo":
      return new ToolError("NO_ACTIVE_PHOTO", "No photo is selected in Lightroom. Select one photo and try again.", true);
    case "target_mismatch":
      return new ToolError(
        "TARGET_CHANGED",
        `The photo selected in Lightroom is not the one this call names: ${err.message}. Call lr_get_active_photo_context or lr_get_preview again to see the selected photo.`,
        false,
      );
    case "bad_response":
      return new ToolError("BRIDGE_PROTOCOL", err.message, false);
    default:
      return new ToolError(err.code.toUpperCase(), err.message, err.recoverable);
  }
}

function fromParam(err: ParamError, lightroom: LightroomVersions): ToolError {
  const codes: Record<ParamError["code"], string> = {
    unknown_parameter: "UNKNOWN_PARAMETER",
    wrong_type: "WRONG_TYPE",
    out_of_range: "OUT_OF_RANGE",
    // Process versions 15.4 and 11.0 are mapped (ARCHITECTURE section 5, Phase 8 D2): an older one is
    // refused, a newer one comes with a Lightroom this engine does not know yet (params\pipeline.ts checkProcessVersion).
    unsupported_process_version: "LEGACY_PROCESS_VERSION",
    newer_process_version: "NEWER_PROCESS_VERSION",
    // Phase 8 (PHASE8_PLAN "The design"): settings that match neither pipeline, or a value of the other one.
    pipeline_unknown: "PIPELINE_UNKNOWN",
    wrong_pipeline: "WRONG_PIPELINE",
    grey_photo: "GREY_PHOTO", // issue #424
  };
  const pv = err.code === "unsupported_process_version" || err.code === "newer_process_version";
  const running = pv && lightroom?.lrc_version ? ` Lightroom ${lightroom.lrc_version} is running.` : "";
  // Every caller of ParamMap.toSdk checks before its write (e.g. session\plan.ts:44, mcp\tools-write.ts:36,
  // sync\source.ts:44 and target.ts:149 before the target's snapshot) [inference: read at 4841ad2; issue #129].
  const unknown = err.code === "unknown_parameter"
    ? "; nothing was written to the photo and no pass was used. The valid names are the keys of `settings` in lr_get_active_photo_context."
    : "";
  return new ToolError(codes[err.code], err.message + unknown + running, false, err.parameter ? { parameter: err.parameter } : undefined);
}

/** `lightroom`: the plugin's hello, when the caller has it, so that a message can name the versions. */
export function toToolError(err: unknown, lightroom?: LightroomVersions): ToolError {
  if (err instanceof ToolError) return err;
  if (err instanceof BridgeError) return fromBridge(err, lightroom);
  if (err instanceof ParamError) return fromParam(err, lightroom);
  if (err instanceof UnknownCameraProfileError) {
    return new ToolError("UNKNOWN_CAMERA_PROFILE", err.message, false, { profile: err.profile });
  }
  if (err instanceof PreviewError) return new ToolError(err.code, err.message, err.recoverable);
  // A mask operation the engine refuses (params\mask-ops.ts): nothing was written; the codes are the masks tools' own.
  if (err instanceof MaskError) return new ToolError(err.code, err.message, false, err.details);
  if (err instanceof IntentError) {
    // INTENT_NOT_FOUND is MCP_TOOLS' code; INVALID_INTENT and INTENT_EXISTS are Phase 3's own.
    const codes: Record<IntentError["code"], string> = { intent_not_found: "INTENT_NOT_FOUND", invalid_intent: "INVALID_INTENT", intent_exists: "INTENT_EXISTS" };
    return new ToolError(codes[err.code], err.message, false, err.problems.length ? { problems: err.problems } : undefined);
  }
  return new ToolError("INTERNAL_ERROR", err instanceof Error ? err.message : String(err), false);
}
