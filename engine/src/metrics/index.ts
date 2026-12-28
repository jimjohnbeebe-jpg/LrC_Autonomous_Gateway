// Entry point of the metrics module (sharp; ARCHITECTURE section 6).

export { computeMetrics, measureImage, summarize } from "./compute.js";
export { deltaMetrics } from "./delta.js";
export { deltaE00 } from "./delta-e.js";
export { EVEN_SPREAD, PATCH_MIN_PX, choosePatch } from "./patch.js";
export type { Patch } from "./patch.js";
export { evenedSharpness } from "./evened.js";
export { CHROMATIC_MIN, CLIP_HIGH, CLIP_LOW, HUE_BIN_DEGREES, HUE_BINS } from "./types.js";
export type { Cast, DeltaE, Lab, Metrics, MetricsDelta, MetricsSummary, PerChannel, Perceptual, PerceptualDelta, Percentiles, RegionStats, Stats, StatsDelta } from "./types.js";
export { GAP_MEASURES, aggregate, lookChecks, referenceGap } from "./reference-gap.js";
export type { CheckResult, LookCheck } from "./reference-gap.js";
export type { GapEntry, RefRange, ReferenceAggregate } from "./reference-gap.js";
export { CHANGE_THRESHOLD, changeMap } from "./change-map.js";
export type { ChangeMap } from "./change-map.js";
export { sampleColor } from "./pixel.js";
export { LUMA_WEIGHTS, SHARPNESS_LONG_EDGE } from "./sharpness.js";
export { boxProblem, boxToRect } from "./regions.js";
export type { PixelRect, Region, RegionBox } from "./regions.js";
export { LookSearch, gridDifference, labGrid } from "./look-match.js";
export { dHash, hashDistance } from "./dhash.js";
export { toneAgreement, toneCells } from "./tone-order.js";
export { findCorrections } from "./correction-features.js";
export type { Corrections, Line } from "./correction-features.js";
export { maskMatte } from "./mask-matte.js";
export type { MaskMatte, MatteRenders } from "./mask-matte.js";
export { VISIBLE, maskEdges } from "./mask-edges.js";
export type { EdgeCheck, EdgeFault } from "./mask-edges.js";
export { rendersDiffer } from "./renders-differ.js";
