// Whether a photo is really black and white, and what makes it so (issues #332 and #333). On a raw photo the profile
// decides: ConvertToGrayscale true under Adobe Landscape read back true, and the photo stayed in colour [handle: GitHub
// issue #332, lr_get_contact_sheet and lr_get_metadata of 2026-12-25]. On a rendered photo the switch is all there is
// (camera-profiles.ts header).

import type { CameraProfiles } from "./camera-profiles.js";
import type { SdkSettings } from "./map.js";
import { ParamError } from "./param-error.js";
import { pipelineOf, type Pipeline } from "./pipeline.js";
import { CAMERA_PROFILE_KEY, CONVERT_TO_GRAYSCALE_KEY, LOOK_KEY } from "./preset-keys.js";

/** The profile a raw photo gets with the switch. */
export const BLACK_AND_WHITE_PROFILE = "Adobe Monochrome";

export function isBlackAndWhite(profiles: CameraProfiles, sdk: Readonly<SdkSettings>, pipeline: Pipeline): boolean {
  if (pipeline === "rendered") return sdk[CONVERT_TO_GRAYSCALE_KEY] === true;
  const look = sdk[LOOK_KEY] as { Parameters?: Record<string, unknown> } | null | undefined;
  if (look?.Parameters?.[CONVERT_TO_GRAYSCALE_KEY] === true) return true;
  const { name } = profiles.identify(sdk[CAMERA_PROFILE_KEY], sdk[LOOK_KEY]);
  return name !== null && profiles.monochrome(name);
}

/**
 * `write` with the profile its ConvertToGrayscale needs on this raw photo: Adobe Monochrome to go black and white from a
 * colour profile. Turning it off under a monochrome profile is refused: the colour profile the photo had is not known.
 */
export function withProfileFor(profiles: CameraProfiles, write: SdkSettings, now: Readonly<SdkSettings>, pipeline: Pipeline): SdkSettings {
  const on = write[CONVERT_TO_GRAYSCALE_KEY];
  if (typeof on !== "boolean" || pipeline === "rendered" || isBlackAndWhite(profiles, now, pipeline) === on) return write;
  if (on) return { ...write, ...profiles.toSdk(BLACK_AND_WHITE_PROFILE) };
  throw new ParamError(
    "wrong_type",
    `${CONVERT_TO_GRAYSCALE_KEY} false would leave this photo black and white: its profile is a monochrome one. Set a colour camera_profile instead (lr_begin_session, then lr_step), or put back a snapshot from before (lr_apply_snapshot)`,
    CONVERT_TO_GRAYSCALE_KEY,
  );
}

/**
 * Why a one-channel grey photo (settings `now`) did not take black and white, for the answer, or "". Lightroom 16.1 took it
 * on such a photo only while another one was open in Develop; a colour photo took it either way [handle:
 * docs\reports\phase11\GREY-JPEG-424.md "Observed"].
 */
export function greyNotTakenHint(now: Readonly<SdkSettings>, written: Readonly<SdkSettings>, notTaken: readonly string[]): string {
  if (written[CONVERT_TO_GRAYSCALE_KEY] !== true || !notTaken.includes(CONVERT_TO_GRAYSCALE_KEY) || !pipelineOf(now).grey) return "";
  return ". Lightroom refuses black and white on a photo with one grey channel while that photo is open in Develop: have the user open another photo first, then call again";
}
