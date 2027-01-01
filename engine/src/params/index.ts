// Entry point of the params module: the pinned LrC 15.5.1 files, loaded and cross-checked.

import cameraProfilesJson from "./camera-profiles.lrc15.json" with { type: "json" };
import presetFormatJson from "./preset-format.lrc15.json" with { type: "json" };
import sdkKeysJson from "./sdk-keys.lrc15.json" with { type: "json" };
import renderedSdkKeysJson from "./sdk-keys.lrc15.rendered.json" with { type: "json" };
import { loadCameraProfiles } from "./camera-profiles.js";
import { ParamMap } from "./map.js";
import { parsePresetFormat, type PresetFormat } from "./preset-format.js";
import { loadSdkKeys, type SdkKeyMap } from "./sdk-keys.js";

export { CAMERA_PROFILE_PARAM, CANONICAL_PARAMS, RENDERED_PARAMS, SUPPORTED_PROCESS_VERSIONS } from "./canonical.js";
export { EMBEDDED_PROFILE, LOAD_WATCH, PIPELINES, WHITE_BALANCE_UNITS, pipelineOf, processVersionLabel } from "./pipeline.js";
export type { Pipeline } from "./pipeline.js";
export type { ParamSpec } from "./canonical.js";
export { lightroomLabel } from "./labels.js";
export { AI_KINDS, AMOUNT_RANGE, amountPct, newerSliders, KIND_LABELS, LOCAL_PARAMS, MASK_TABLE_KEY, MaskError, aiError, amountOf, computed, isAiKind, pointOf, readTable, tableInfo, verifyTable } from "./mask-table.js";
export type { AiKind, Correction, LocalParam, MaskKind } from "./mask-table.js";
export { summarize } from "./mask-summary.js";
export type { MaskSummary } from "./mask-summary.js";
export { aiPartsComputed, hideMasks, maskNames, onlyMask, wholePhoto } from "./mask-xray.js";
export { boundsOf, instanceOf, pickInstance, withInstance } from "./mask-person.js";
export { CROP, IDENTITY, MIRRORED, NO_CROP, boxToView, cropDiffers, cropFrame, cropInView, cropKeys, cropSettings, cropShare, cropView, isIdentity, needsSize, ratioOf, toPhoto, toView, withMirrorMapping } from "./crop-frame.js";
export type { CropFrame, CropRequest, CropView, UprightBox } from "./crop-frame.js";
export { fitWarp, lensBends, lensState, type LensWarp, type Pair } from "./lens-warp.js";
export { placeCrop, wholeShape, type PlacedCrop } from "./crop-place.js";
export { OUTSIDE_WARN, outsideShare, outsideWarnings } from "./crop-share.js";
export type { Box } from "./mask-person.js";
export { REFUSED_KINDS, checkKind } from "./mask-build.js";
export { colorRangeOf, depthMapMissing, everyDistance } from "./mask-range.js";
export type { CopySample, Lab } from "./mask-range.js";
export { BRUSH_LIMITS, BRUSH_RADIUS } from "./mask-brush.js";
export { CONTROLLER_PARAMS, CURVE_CHANNELS, CURVE_LIMITS, curveRestore, curveWrites, curvesOf, swatchRequest, swatchRestore, swatchesOf } from "./mask-controller.js";
export type { CurveChannel, CurvePoints, Curves } from "./mask-controller.js";
export { GRADE_FIELDS, GRADE_PARAMS, GRADE_WHEELS, gradeRestore, gradeValues, gradingOf } from "./mask-grading.js";
export type { Grading, Wheel } from "./mask-grading.js";
export { aiDigests, aiWatch, applyOp, controllerEdit, correctionIds, firstComponent, named, precheck, storedSliders, storedValues, tableSettings, withCopiedSample } from "./mask-ops.js";
export type { CreateOp, EditOp, Geometry, MaskOp, OpResult } from "./mask-ops.js";
export { carriedMasks, maskAnswers, type CarriedMasks } from "./mask-carry.js";
export { MODE_NAMES, VERIFIED_FORMS, formOf, uncaptured } from "./mask-combine.js";
export type { Combine } from "./mask-combine.js";
export { CameraProfiles, UnknownCameraProfileError, isEmptyLook } from "./camera-profiles.js";
export type { CameraProfileEntry, ProfileIdentity } from "./camera-profiles.js";
export { CUSTOM_WHITE_BALANCE_PARAMS, GREY_PHOTO_REASON, ParamError, ParamMap, READBACK_TOLERANCE, canonicalValuesEqual, differingSettings, writeContext } from "./map.js";
export type { CanonicalSettings, CanonicalValue, FromSdkResult, ReadbackMismatch, SdkSettings, WriteContext } from "./map.js";
export { companionsBack, type CompanionsBack } from "./put-back.js";
export { SdkKeyMap, UnknownSdkKeyError } from "./sdk-keys.js";
export { summarizeSettings, type SettingsRecord, type SettingsGroup } from "./settings-summary.js";
export { RESET_UNNAMED_KEYS, resetKept, resetPlain } from "./reset-check.js";
export { BOKEH, GLOBAL_POINT_COLORS_KEY, LENS_BLUR_KEY, OPACITY_SPOT_TYPE, bokehMoved, depthLayerOf, focalByHand, globalPointColorsOf, addedSwatch, globalSwatchRequest, lensBlurMissing, lensBlurOf, lensBlurStored, lensBlurWrites, pointColorsTook, roundedSource, spotOpacity, spotsOf, spotsTook, storedSpots, unstamped } from "./develop-panels.js";
export type { LensBlurRequest, Spot } from "./develop-panels.js";
export { distance as spotDistance, SPOT_TYPES, isGenerated, othersKept, reached, spotAt, spotPrint, spotReach, spotSource, unitsTo } from "./spot-moves.js";
export type { Response as SpotResponse, SpotType, Units as SpotUnits } from "./spot-moves.js";
export type { PointColorsOp } from "./mask-point-colors.js";
export { HDR_MODE_KEY, SDR_NAMES, SDR_SLIDERS, hdrOf, hdrWrites } from "./hdr.js";
export type { HdrRequest, HdrState, SdrSlider, SdrValues } from "./hdr.js";
export { rangeParams, type RangeParam } from "./develop-range.js";
export { greyNotTakenHint, isBlackAndWhite, withProfileFor } from "./black-and-white.js";
export { absentFeature, differingFromStored } from "./absent.js";
export { sdkPassthrough, type Passthrough } from "./sdk-passthrough.js";
export { UPRIGHT_KEYS, UPRIGHT_LIMITS, transformOn, uprightIsNone, uprightNotTaken, uprightWrite, type UprightGuide, type UprightWrite } from "./upright.js";
export {
  AS_SHOT_WHITE_BALANCE,
  CAMERA_PROFILE_KEY,
  CONVERT_TO_GRAYSCALE_KEY,
  LOOK_KEY,
  CUSTOM_WHITE_BALANCE,
  PROCESS_VERSION_KEY,
  PROFILE_KEYS,
  RENDERED_PROFILE_KEYS,
  TONE_CURVE_NAME_KEY,
  WHITE_BALANCE_KEY,
  sdkKeysOf,
} from "./preset-keys.js";
export { aiCorrectionIds, aiMaskUnfinished, hasAiMask, readPreset, withoutVolatileIds, type PresetReading } from "./preset-read.js";
export { parsePresetFormat, readPresetFormatFile } from "./preset-format.js";
export type { NumberFormat, PresetFormat } from "./preset-format.js";

/** How Lightroom writes a preset file, pinned from its own (preset-format.lrc15.json). */
export function loadDefaultPresetFormat(): PresetFormat {
  return parsePresetFormat(presetFormatJson as unknown);
}

export { settingsHash } from "./fingerprint.js";

/** Each pipeline's pinned key dump: sdk-keys.lrc15.json (raw) and sdk-keys.lrc15.rendered.json (S10). */
export function loadDefaultSdkKeys(): { raw: SdkKeyMap; rendered: SdkKeyMap } {
  return { raw: loadSdkKeys(sdkKeysJson as unknown), rendered: loadSdkKeys(renderedSdkKeysJson as unknown) };
}

/** The map over both pipelines' pinned key dumps and the profile pairs (camera-profiles.lrc15.json). */
export function loadDefaultParamMap(): ParamMap {
  return new ParamMap(loadDefaultSdkKeys(), loadCameraProfiles(cameraProfilesJson as unknown));
}
