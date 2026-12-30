// Entry point of the sync module: lr_sync_series (PRD 6.10; sync.ts has the overview).

export { blend, jumpsOf } from "./blend.js";
export { LUMA_TOLERANCE, MAX_RENDERS, solveExposure } from "./exposure.js";
export type { Point, Solved } from "./exposure.js";
export { MIN_SHIFT, SAME_LIGHT_SECONDS, heldBack } from "./hold-back.js";
export { MASK_GROUPS, applyMask, groupOf } from "./mask.js";
export type { MaskGroup } from "./mask.js";
export { resolveSource } from "./source.js";
export type { ResolvedSource, SyncSource } from "./source.js";
export { syncAll, syncSeries } from "./sync.js";
export type { Skip, SyncTargets } from "./targets.js";
export { splitTransferable } from "./transfer.js";
export type { NotTransferable } from "./transfer.js";
export { MAX_TARGETS, SHEET_TARGETS, SYNC_PLUGIN } from "./types.js";
export type { MaskMode, SyncArgs, SyncDeps, SyncOutput, SyncRun, TargetResult } from "./types.js";
