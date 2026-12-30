// The two pipelines Lightroom develops photos through (Phase 8, AVG-017): "raw" (camera raw files and
// raw DNGs) and "rendered" (JPEG, TIFF, PNG, PSD, PSB, HEIC, AVIF, JXL, rendered DNGs). A photo's
// pipeline is read from its own settings at every read, never from its extension or file_format: a
// ".jpeg" reported HEIC and a ".dng" can be either [handle: PHASE8_PLAN "What Lightroom actually does",
// items 1-2; docs/reports/phase8/probes/].
//
// The signals [handle: docs/reports/phase8/S10/s10_check_2026-10-09T12-24-50-743Z.json census: 31
// photos, 13 raw and 18 rendered, none unknown; engine/src/params/sdk-keys.lrc15.rendered.json, whose 18
// rendered dumps carry IncrementalTemperature and no Temperature, the raw pin the reverse]:
//   - raw: the Kelvin Temperature key, and no IncrementalTemperature;
//   - raw too: neither key, and a CameraProfile other than "Embedded". Lightroom leaves Temperature and Tint out of a
//     raw just imported [handle: docs\reports\phase11\DEVELOP-309.md "Run 1": both NEFs, LrC 16.1, 2026-12-24], and
//     after a Reset or a preset too, until it has worked the photo out again; a known Adobe bug since LR 12.2
//     [community: https://community.adobe.com/bug-reports-674/p-sdk-photo-getdevelopsettings-sometimes-returns-nil-for-temperature-and-tint-664106].
//     No rendered photo seen lacks IncrementalTemperature, the census's 18 or the freshly imported JPEG of that run.
//     Until then temperature and tint are absent, as after a preset without them (map.ts LR_UNSET);
//   - rendered: IncrementalTemperature, no Temperature, and CameraProfile "Embedded".
//   - rendered too, and grey: none of the three keys, and ConvertToGrayscale there. A JPEG with one channel has no white
//     balance and no profile, nor Saturation and Vibrance until one is written [handle: https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/424;
//     docs\reports\phase11\GREY-JPEG-424.md "Readings"]. The pipelines differ only in white balance and profile, and the map
//     refuses both on such a photo (map.ts toSdk), so a photo of another kind read as this one gets no wrong number.
// "Embedded" alone does not mean rendered: raw DNGs also took "Embedded" [handle: LR_SDK_NOTES
// "Recorded in Phase 8"; PHASE8_PLAN row 2 cell, item 6]. Anything else is "unknown" and refused by
// the map (PIPELINE_UNKNOWN), never guessed (rule 03). Spike S10's census rule (devtools\s10-config.ts
// pipelineOf) read a raw photo with "Embedded" as unknown; reading it as raw follows that finding [inference].

import { CANONICAL_PARAMS, PROCESS_VERSION_LABELS, RENDERED_WHITE_BALANCE, SUPPORTED_PROCESS_VERSIONS } from "./canonical.js";
import { ParamError } from "./param-error.js";
import { CAMERA_PROFILE_KEY, CONVERT_TO_GRAYSCALE_KEY } from "./preset-keys.js";

export type Pipeline = "raw" | "rendered";
export const PIPELINES: readonly Pipeline[] = ["raw", "rendered"];

/** The CameraProfile value of every rendered photo [handle: camera-profiles.lrc15.json "Color", "Monochrome"]. */
export const EMBEDDED_PROFILE = "Embedded";

/** What the temperature and tint sliders' numbers mean on each pipeline: Kelvin, or a relative -100..100. */
export const WHITE_BALANCE_UNITS: Readonly<Record<Pipeline, "kelvin" | "relative">> = { raw: "kelvin", rendered: "relative" };

const RAW_TEMPERATURE_KEY = (CANONICAL_PARAMS.get("temperature") as { sdkKey: string }).sdkKey;
/** A raw's temperature and tint, which Lightroom leaves out at times. */
export const RAW_WHITE_BALANCE_KEYS: readonly string[] = [RAW_TEMPERATURE_KEY, (CANONICAL_PARAMS.get("tint") as { sdkKey: string }).sdkKey];
const RENDERED_TEMPERATURE_KEY = RENDERED_WHITE_BALANCE.keys.temperature;

/** Lightroom's number for a setting without a value; the map reads it as absent. */
export const LR_UNSET = -999999;

/**
 * The names the plugin's wait for a raw still loading in Develop reads, sent in hello (bridge LoadWatch), so the plugin
 * names no SDK key (rule 03). The same signals as pipelineOf's "raw too" case.
 */
export const LOAD_WATCH = { filled: [RAW_TEMPERATURE_KEY, RENDERED_TEMPERATURE_KEY], unset: LR_UNSET, profile: CAMERA_PROFILE_KEY, rendered: EMBEDDED_PROFILE };

export type PipelineSignals = { kelvin_temperature: boolean; incremental_temperature: boolean; camera_profile: string | null };

/** The photo's pipeline from its getDevelopSettings() table, with the signals it was read from. `grey`: a rendered photo without white balance and profile (one channel). */
export function pipelineOf(sdk: Readonly<Record<string, unknown>>): { pipeline: Pipeline | "unknown"; grey: boolean; signals: PipelineSignals } {
  const profile = sdk[CAMERA_PROFILE_KEY];
  const signals: PipelineSignals = {
    kelvin_temperature: typeof sdk[RAW_TEMPERATURE_KEY] === "number",
    incremental_temperature: typeof sdk[RENDERED_TEMPERATURE_KEY] === "number",
    camera_profile: typeof profile === "string" ? profile : null,
  };
  const rawProfile = signals.camera_profile !== null && signals.camera_profile !== EMBEDDED_PROFILE;
  const raw = !signals.incremental_temperature && (signals.kelvin_temperature || rawProfile);
  const rendered = !signals.kelvin_temperature && signals.incremental_temperature && signals.camera_profile === EMBEDDED_PROFILE;
  const grey = !signals.kelvin_temperature && !signals.incremental_temperature && signals.camera_profile === null && typeof sdk[CONVERT_TO_GRAYSCALE_KEY] === "boolean";
  return { pipeline: raw ? "raw" : rendered || grey ? "rendered" : "unknown", grey, signals };
}

/** "15.4 (Version 6)": the number with Lightroom's name for it, when known. */
export function processVersionLabel(pv: string): string {
  const name = PROCESS_VERSION_LABELS[pv];
  return name ? `${pv} (${name})` : pv;
}

/**
 * Refuse a process version the map does not support: an older one must be updated, with lr_set_process_version
 * (issue #214) or in Lightroom (the menu path in the message is [unverified]); a newer one comes with a Lightroom update.
 */
export function checkProcessVersion(pv: string): void {
  if (SUPPORTED_PROCESS_VERSIONS.includes(pv)) return;
  const supported = `(supported: ${SUPPORTED_PROCESS_VERSIONS.map(processVersionLabel).join(", ")})`;
  // A newer process version comes with a Lightroom update; updating the photo cannot help then [inference].
  if (SUPPORTED_PROCESS_VERSIONS.every((v) => compareVersions(pv, v) > 0)) {
    throw new ParamError(
      "newer_process_version",
      `Process version ${pv} is newer than this engine knows ${supported}, so editing this photo is unavailable until the engine supports it; reading its context still works.`,
    );
  }
  const newest = PROCESS_VERSION_LABELS[SUPPORTED_PROCESS_VERSIONS[0] as string] as string; // "Version 6"
  throw new ParamError(
    "unsupported_process_version",
    `Process version ${pv} is not supported ${supported}: update the photo's process version first, with lr_set_process_version ` +
      `(version ${newest.replace("Version ", "")}, confirm: true, after asking the user) or in Lightroom (Develop module, Settings > Process > ${newest}).`,
  );
}

/** Dotted versions compared by number per component ("15.10" > "15.4", "15.4.1" > "15.4"); NaN counts as not newer. */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The signals in words, for PIPELINE_UNKNOWN. */
export function describeSignals(s: PipelineSignals): string {
  const has = (yes: boolean, key: string): string => `${key} ${yes ? "present" : "absent"}`;
  return `${has(s.kelvin_temperature, RAW_TEMPERATURE_KEY)}, ${has(s.incremental_temperature, RENDERED_TEMPERATURE_KEY)}, ${CAMERA_PROFILE_KEY} ${s.camera_profile === null ? "absent" : `"${s.camera_profile}"`}`;
}
