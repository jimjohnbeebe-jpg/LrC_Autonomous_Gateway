// Entry point of the metrics module (sharp; ARCHITECTURE section 6).

export { computeMetrics, measureImage, summarize } from "./compute.js";
export { deltaMetrics } from "./delta.js";
export { evenedSharpness } from "./evened.js";
export { lightColor } from "./neutral.js";
export type { Light } from "./neutral.js";
export { deliveredThumb, measureDelivered } from "./delivered.js";
export type { Delivered } from "./delivered.js";
export { evBetween, whiteBetween } from "./light-shift.js";
export { CHROMATIC_MIN, CLIP_HIGH, CLIP_LOW, HUE_BIN_DEGREES, HUE_BINS } from "./types.js";
export type { Cast, Lab, Metrics, MetricsDelta, MetricsSummary, PerChannel, Perceptual, PerceptualDelta, Percentiles, RegionStats, Stats, StatsDelta } from "./types.js";
export { GAP_MEASURES, aggregate, lookChecks, referenceGap } from "./reference-gap.js";
export type { CheckResult, LookCheck } from "./reference-gap.js";
export type { GapEntry, RefRange, ReferenceAggregate } from "./reference-gap.js";
export { sampleColor } from "./pixel.js";
export { LUMA_WEIGHTS, SHARPNESS_LONG_EDGE } from "./sharpness.js";
export { boxProblem, boxToRect } from "./regions.js";
export type { PixelRect, Region, RegionBox } from "./regions.js";
export { dHash, hashDistance } from "./dhash.js";
export { toneAgreement, toneCells } from "./tone-order.js";
export { findCorrections } from "./correction-features.js";
export type { Corrections, Line } from "./correction-features.js";
