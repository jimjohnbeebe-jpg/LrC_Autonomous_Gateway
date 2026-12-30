// What of a sync's copied settings can go onto one target (Phase 8 row 5, PHASE8_PLAN "Propagation"):
// the shared groups transfer; white balance and the camera profile do not cross pipelines, and are
// reported as `not_transferable` with the reason instead of failing the target. Lightroom's own Sync
// gets this silently wrong: a photo not loaded in Develop stores the other pipeline's profile pair and
// out-of-range values as written [handle: docs\reports\phase8\S10.md "Observed", "Run 1"].
//   - camera_profile: a profile belongs to one pipeline (camera-profiles.ts pipeline()).
//   - temperature, tint: Kelvin on raw, relative -100..100 on rendered (pipeline.ts WHITE_BALANCE_UNITS).
//     With the source's pipeline known (a recipe from engine 0.21.0 on) and different from the target's,
//     the numbers mean something else and are not written. With it unknown (bare {settings}, an older
//     recipe) each target checks the value against its own range, and a refused value is reported
//     [stated: Jim, 2026-10-09, "Go" to the row 5 plan, decision P2 A].

import { CAMERA_PROFILE_PARAM, GREY_PHOTO_REASON, ParamError, WHITE_BALANCE_UNITS, writeContext, type CanonicalSettings, type ParamMap, type Pipeline } from "../params/index.js";
import { groupOf, type MaskGroup } from "./mask.js";

export type NotTransferable = { group: MaskGroup; names: string[]; reason: string };
export type Transferable = { writable: CanonicalSettings; not_transferable: NotTransferable[] };

/** The photo synced to, from its read. */
type SyncTarget = { pipeline: Pipeline; process_version: string; grey?: boolean; settings?: CanonicalSettings };

/** The colour sliders Lightroom leaves out of a one-channel grey photo (saturation, vibrance; HSL too once it is black and white). */
const COLOUR = /^(saturation|vibrance|hsl\..*)$/;
const WHITE_BALANCE_NAMES = new Set(["temperature", "tint"]);

/** Why a white balance value does not go onto the target, or null when it does. */
function whiteBalanceReason(map: ParamMap, name: string, value: unknown, source: Pipeline | null, target: SyncTarget): string | null {
  if (source !== null) {
    if (source === target.pipeline) return null;
    return `the source photo is on the ${source} pipeline (${WHITE_BALANCE_UNITS[source]} units) and this photo on the ${target.pipeline} pipeline (${WHITE_BALANCE_UNITS[target.pipeline]} units): the numbers mean different things, so the white balance is not synced`;
  }
  try {
    map.toSdk({ [name]: value }, writeContext(target));
    return null;
  } catch (err) {
    if (!(err instanceof ParamError)) throw err;
    return `${err.message}: this photo is on the ${target.pipeline} pipeline (${WHITE_BALANCE_UNITS[target.pipeline]} units), and the source's pipeline is not known`;
  }
}

/**
 * Split the copied settings for one target: `writable` is checked against the target's pipeline by the
 * caller (map.toSdk); `not_transferable` lists the white balance and camera profile left out, by group, and
 * the B&W mixer when `target.settings` (its read) has none and no monochrome profile goes with it, and Glow that is
 * off in the source (amount 0) when the target has no Glow setting (issue #348).
 */
export function splitTransferable(map: ParamMap, copied: Readonly<CanonicalSettings>, source: Pipeline | null, target: SyncTarget): Transferable {
  const writable: CanonicalSettings = {};
  // The B&W mixer is there only on a black-and-white photo [handle: docs\reports\phase10\S14.md "d. B&W mixer"]:
  // it goes onto a target that has it, or with a monochrome profile copied onto this pipeline.
  const profile = copied[CAMERA_PROFILE_PARAM];
  const profiles = map.cameraProfiles();
  const toMono = target.grey !== true && typeof profile === "string" && profiles.pipeline(profile) === target.pipeline && profiles.monochrome(profile);
  const reasons = new Map<MaskGroup, { names: string[]; reason: string }>();
  const leaveOut = (name: string, reason: string): void => {
    const group = groupOf(name) as MaskGroup;
    const entry = reasons.get(group) ?? { names: [], reason };
    entry.names.push(name);
    reasons.set(group, entry);
  };
  for (const [name, value] of Object.entries(copied)) {
    if (target.grey === true && (name === CAMERA_PROFILE_PARAM || WHITE_BALANCE_NAMES.has(name))) {
      leaveOut(name, GREY_PHOTO_REASON);
      continue;
    } else if (target.grey === true && target.settings !== undefined && !(name in target.settings) && COLOUR.test(name)) {
      leaveOut(name, "this photo's file holds one grey channel, no colour to change");
      continue;
    }
    if (name === CAMERA_PROFILE_PARAM && typeof value === "string") {
      const its = map.cameraProfiles().pipeline(value);
      if (its !== target.pipeline) {
        leaveOut(name, `"${value}" is a ${its}-pipeline profile and this photo is on the ${target.pipeline} pipeline: it keeps its own profile`);
        continue;
      }
    } else if (name.startsWith("bw.") && !toMono && target.settings !== undefined && !(name in target.settings)) {
      leaveOut(name, "the B&W mixer exists only on a black-and-white photo, and this photo is in colour");
      continue;
    } else if (name.startsWith("glow.") && copied["glow.amount"] === 0 && target.settings !== undefined && !(name in target.settings)) {
      leaveOut(name, "Glow is off in the source (amount 0) and this photo has no Glow setting (Lightroom Classic 16 or later)");
      continue;
    } else if (WHITE_BALANCE_NAMES.has(name)) {
      const reason = whiteBalanceReason(map, name, value, source, target);
      if (reason !== null) {
        leaveOut(name, reason);
        continue;
      }
    }
    writable[name] = value;
  }
  return { writable, not_transferable: [...reasons].map(([group, { names, reason }]) => ({ group, names: names.sort(), reason })) };
}
