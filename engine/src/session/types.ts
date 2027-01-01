// The session module's types: the tool arguments and outputs, the dependencies, and the state of
// the open session (manager.ts has the overview).

import type { BridgeClient, HudStage } from "../bridge/index.js";
import type { IntentLibrary, LoadedIntent, ToneMode } from "../intents/index.js";
import type { AiTrace, ClientIdentity, SessionLogData, SessionLogFiles } from "../log/index.js";
import type { Lab, Metrics, Region, RegionBox } from "../metrics/index.js";
import type { CanonicalSettings, CanonicalValue, CopySample, CropRequest, EditOp, Geometry, ParamMap, Pipeline } from "../params/index.js";
import type { RenderedPreview } from "../preview/index.js";
import type { KnownLogFolders, PageRead } from "../settings/index.js";
import type { AiJob } from "./ai-masks.js";
import type { AiTimings } from "./ai-update.js";
import type { MixPart } from "./mix.js";
import type { Limits, Slope } from "./plan.js";
import type { ReferenceSet, ReferenceSize, ReferenceSpec } from "./reference-types.js";
import type { RenderStore } from "./renders.js";
import type { UserMove } from "./user-moves.js";

export type SessionOutput = { json: Record<string, unknown>; image?: Buffer; log?: Record<string, unknown> };
/** `measureEdge`: the session's measure_long_edge (preview\service.ts PreviewRequest), null when off. */
export type RenderRequest = { longEdge: number; quality: number; targetUuid: string; regions: readonly Region[]; measureEdge: number | null };
export type ReturnImage = "after" | "before_after" | "none";
/** The mask tools also take a map of what the pass changed (change-view.ts, issue #400). */
export type MaskReturnImage = ReturnImage | "change_map";
export type RegionKind = "skin" | "fur" | "sky" | "custom";

/** The copies of Variants mode, in order; each takes its priors from the intent's variant of that letter. */
export const VARIANT_IDS = ["A", "B", "C"] as const;
export type VariantId = (typeof VARIANT_IDS)[number];
/** The photos a session edits: the master (Converge mode), or a copy (Variants mode). */
export type TargetId = "master" | VariantId;

/** A learned preference an edit starts from (memory\learned.ts Overlay): the slider, its offset, and the evidence in words. */
export type LearnedPrior = { id: string; name: string; value: number; why: string };

export type BeginArgs = {
  /** Optional: without one, pass 0 writes no profile and no priors (issue #108). */
  intent_id?: string | undefined;
  /** Replaces the intent's profile at pass 0 (PRD FR-4.3, "unless Claude overrides"); of the photo's pipeline. */
  profile?: string | undefined;
  /** Replaces the intent's clip_baseline (issue #130): true, pass 0 pulls clipping in and a pass corrects an end over before it. */
  clip_baseline?: boolean | undefined;
  mode?: "converge" | "variants" | undefined;
  /** Variants mode: how many copies, 2-3 (A, B, C) [stated: Jim, 2026-09-27, "Go with A"]. */
  variant_count?: number | undefined;
  max_passes?: number | undefined;
  guardrails?: { clip_high_pct?: number | undefined; clip_low_pct?: number | undefined } | undefined;
  notes?: string | undefined;
  long_edge?: number | undefined;
  /** Issue #168: export and measure each render at this long edge; Claude still sees long_edge. */
  measure_long_edge?: number | undefined;
  return_image?: ReturnImage | undefined;
  /** Issue #155 R1: the AI's own model name; logged and shown, never used for decisions. */
  model?: string | undefined;
  /** Issue #161: check the call and return pass 0's plan, with no snapshot, no write and no session (dry-run.ts). */
  dry_run?: boolean | undefined;
  /** Issue #163: set the regions the last session on this photo ended with again (history.ts). */
  keep_regions?: boolean | undefined;
  /** Phase 10 row 8 (references.ts): photos each pass is compared with; replaces the intent's. */
  references?: ReferenceSpec | undefined;
  /** Phase 10 R3: replaces the intent's tone_mode. */
  tone_mode?: ToneMode | undefined;
  /** Issue #482, step M2: the user's learned preferences for a look and a photo (learned.ts); set by the mcp layer, never by the tool schema. */
  learned?: ((about: { intent_id: string; category: string | undefined; pipeline: Pipeline }) => LearnedPrior[]) | undefined;
  /** The MCP client (mcp\client-info.ts); set by the mcp layer, never by the tool schema. */
  client?: ClientIdentity | null | undefined;
};
export type StepArgs = {
  session_id: string;
  target?: TargetId | undefined;
  /** Exactly one of `settings` and `from_passes` (mix.ts, issue #407). */
  settings?: Record<string, unknown> | undefined;
  from_passes?: MixPart[] | undefined;
  /** Sliders the user moved and now lets the AI change again (user-moves.ts). */
  release?: string[] | undefined;
  rationale: string;
  return_image?: ReturnImage | undefined;
};
export type ProbeArgs = { session_id: string; target?: TargetId | undefined; sliders: string[]; magnitude?: number | undefined };
export type RegionArgs = {
  session_id: string;
  regions: Array<{ kind: RegionKind; label: string; box: RegionBox; preserve?: boolean | undefined; max_delta_e?: number | undefined }>;
};
export type SelectArgs = { session_id: string; variant: VariantId };
/** lr_end_session; "abandon" (engine 0.26.0, issue #124) ends the session without a Lightroom call (abandon.ts). */
export type EndArgs = { session_id: string; outcome: "accept" | "revert" | "abandon" };
/** The ends that reach Lightroom (end.ts). */
export type FinishArgs = EndArgs & { outcome: "accept" | "revert" };
/**
 * lr_approve_pass: `confirmed` states that the user approved in chat, as lr_save_intent's does
 * [stated: Jim, 2026-09-30, "Go with recommendations" on the PHASE5_PLAN row 6 plan, D2-A].
 */
export type ApproveArgs = { session_id: string; confirmed: boolean };
/** The mask tools (masks.ts, GitHub issue #59): each change is a pass of the session's photo [stated: Jim, 2026-10-03, "Own pass (Recommended)"]. */
export type ListMasksArgs = { session_id: string; target?: TargetId | undefined; live_mask_id?: string | undefined };
type MaskPassArgs = { session_id: string; target?: TargetId | undefined; rationale: string; return_image?: MaskReturnImage | undefined };
export type CreateMaskArgs = MaskPassArgs & {
  kind: string;
  name?: string | undefined;
  geometry?: Geometry | undefined;
  /** People kinds: a point on the person (0-1). */
  point?: { x: number; y: number } | undefined;
  sliders?: Record<string, number> | undefined;
  amount?: number | undefined;
  grading?: EditOp["grading"];
  /** color_range: take the sample of a colour range already on this photo or on `target` (issue #210, Automaat PR #341). */
  copy_sample_from?: CopySample | undefined;
};
/** lr_edit_mask: the edit as params\mask-ops.ts takes it (issue #131: `combine` adds a part, `part` edits one). */
export type EditMaskArgs = MaskPassArgs & Omit<EditOp, "op">;
export type DeleteMaskArgs = MaskPassArgs & { mask_id: string };
/** lr_balance_mask (mask-balance.ts, issue #426): no pass. */
export type BalanceMaskArgs = { session_id: string; target?: TargetId | undefined; mask_id: string; amounts?: number[] | undefined };
/** lr_crop (crop.ts, issue #115): one pass, the crop in 0-1 of the photo upright and uncropped. */
export type CropArgs = Omit<MaskPassArgs, "return_image"> & CropRequest & { return_image?: ReturnImage | undefined };

export type SessionDeps = {
  client: BridgeClient;
  map: ParamMap;
  intents: IntentLibrary;
  render: (request: RenderRequest) => Promise<RenderedPreview>;
  /** The session log folder, or a function giving it at each session start (settings\folders.ts). */
  logDir: string | (() => string);
  /** Reads the settings page at lr_begin_session (settings\store.ts PageSettings.read, which also moves the folders); settings\read.ts readPage on the client when absent. */
  readPage?: () => Promise<PageRead>;
  /** The log folders session logs were written to (settings\log-folders.ts): begin records its folder, lr_get_session_log searches them. */
  logFolders?: KnownLogFolders;
  engineVersion: string;
  /** The memory an edit's renders may take (renders.ts RENDERS_LIMIT_BYTES when absent). */
  rendersLimitBytes?: number;
  now?: () => Date;
  newId?: () => string;
  /** false: masks are never measured against the lens correction (lens-check.ts); tests whose sim draws no mask set it. */
  lensCheck?: boolean;
  /** How long create_virtual_copies may take (tests shorten it); COPIES_TIMEOUT_MS by default. */
  copiesTimeoutMs?: number;
  /** How long lr_step waits for an approval (tests shorten it); approval.ts APPROVAL_WAIT_MS by default. */
  approvalWaitMs?: number;
  /** The AI mask waits (tests shorten them); ai-update.ts AI_TIMINGS by default. */
  aiTimings?: Partial<AiTimings>;
  /** Phase 10 row 8 (references.ts): render a reference photo by uuid, selected or not, read only; no references without it. */
  renderReference?: (r: { uuid: string } & ReferenceSize) => Promise<RenderedPreview>;
  /** Phase 10 row 8: the uuids of the first `limit` photos of a collection named as lr_list_collections shows it, and how many it holds. */
  collectionPhotos?: (name: string, limit: number) => Promise<{ uuids: string[]; count: number }>;
  /** The HUD (hud\publisher.ts, PHASE5_PLAN row 5); no HUD updates without it. */
  hud?: HudSink;
};

/**
 * What the session loop tells the HUD. `stage` builds the whole update from the session and returns
 * at once: it never throws and never waits for the plugin. `settle` resolves once the HUD has the
 * session's current state, or after a short wait (before the session selects a photo the HUD must
 * know first).
 */
export type HudSink = {
  stage(s: Session, stage: HudStage, options?: { note?: string; open?: boolean; closeAfter?: number }): void;
  settle(s: Session): Promise<void>;
};

/** Where an end by the user came from: a HUD button or a menu item (PRD FR-1.1). */
export type UserSource = "hud" | "menu";
/** Who approved a pass (approval.ts): the HUD (or menu), the AI client on the user's word in chat, or the user's pick. */
export type ApprovalBy = UserSource | "ai" | "pick";

/** An Abort or Accept from the HUD or the menu, as the session keeps it until the session ends. */
export type UserEnd = {
  source: UserSource;
  click_id: string;
  /** When the engine received the event, and performance.now() then (for the log's done_ms). */
  received: Date;
  t0: number;
  /** An Abort: pending until the photo is back; failed when the revert failed (a new click retries). */
  state: "pending" | "failed";
  /** The operation an Abort stopped, if one was running. */
  interrupted: string | null;
};

/**
 * A HUD action Claude has not been told of yet; the next session tool result lists it (`hud_actions`).
 * `deck_fallback`: the Deck was started for this edit but did not connect, or was lost, so the classic
 * HUD opened (hud\sinks.ts, fix/deck-relaunch).
 */
export type HudNotice =
  | { action: "pick"; variant: VariantId; source: UserSource; at: string }
  | { action: "deck_fallback"; note: string; at: string };

/** What every session operation works with: the dependencies, with the clock and id source resolved. */
export type SessionContext = { deps: SessionDeps; now: () => Date; newId: () => string };

export { COPIES_TIMEOUT_MS, WRITE_TIMEOUT_MS } from "./timeouts.js";
/** At most this many regions per session [inference: each one is measured on every render]. */
export const MAX_REGIONS = 8;

/** A preserved region's hue and saturation when it was set, on one photo of the session. */
export type RegionBaseline = { hue_mean: number | null; saturation_mean: number };
/**
 * `baselines` by photo: each photo is guarded against its own values (the copies look different); empty unless `preserve`.
 * `lab_baselines`: every region's colour when it was set, by photo, for `delta_e_00.baseline` (issue #396) and the `max_delta_e` guard (issue #421).
 * `patches`: where in the box that colour is measured, by photo (patches.ts, issue #420); null: the box is too small for a patch, so all of it.
 */
export type RegionState = { kind: RegionKind; label: string; box: RegionBox; preserve: boolean; baselines: Partial<Record<TargetId, RegionBaseline>>; lab_baselines: Partial<Record<TargetId, Lab>>; patches: Partial<Record<TargetId, RegionBox | null>>; max_delta_e?: number };
/** A render of a session photo, with the settings it shows (to tell when the photo changed outside the session). */
export type Rendered = {
  metrics: Metrics;
  jpeg: Buffer;
  hash: string;
  width: number;
  height: number;
  timings: RenderedPreview["timings"];
  settings: CanonicalSettings;
  /** The mask table it shows (params\mask-table.ts tableInfo fingerprint). */
  masks: string;
  /** The long edge the render was asked for (a session preview may use another than the session's). */
  longEdge: number;
  /** HDR was on (hdr.ts). */
  hdr: boolean;
  preview: RenderedPreview;
};

/** One photo the session edits, with its own pass count, last render and probe slopes. */
export type Target = {
  id: TargetId;
  /** The intent's label for the variant ("natural"); null for the master. */
  label: string | null;
  uuid: string;
  local_id: number;
  filename: string | null;
  copy_name: string | null;
  process_version: string;
  /** The photo's pipeline (params\pipeline.ts): which keys and ranges its temperature and tint take. */
  pipeline: Pipeline;
  /** The photo is in HDR edit mode (params FromSdkResult.hdr), as of its last read (io.ts readSdk): its point curves' keys. */
  hdr: boolean;
  /** A one-channel grey photo (params FromSdkResult.grey): no white balance, no profile. */
  grey: boolean;
  camera_profile: string | null;
  passes: number;
  endReason: "converged" | "cap_reached" | null;
  last: Rendered | null;
  /** The lens settings the regions' patches were chosen under (patches.ts); null before lr_set_regions measured this photo. */
  patchGeometry: string | null;
  /** The settings after the engine's last write, and the sliders the user moved since pass 0 (user-moves.ts, issue #379). */
  known: CanonicalSettings | "unread" | null;
  held: Map<string, CanonicalValue>;
  slopes: Map<string, Slope>;
};

export type Session = {
  id: string;
  short: string;
  startedAt: Date;
  /** BeginArgs.client and .model (issue #155 R1), when given. */
  client?: ClientIdentity;
  model?: string;
  intent: LoadedIntent;
  /** BeginArgs.profile: pass 0 writes it in place of the intent's. */
  profile: string | null;
  /** The user's learned preferences this edit starts from (learned.ts); none when the memory has none for it. */
  learned: LearnedPrior[];
  /** BeginArgs.clip_baseline ?? the intent's ?? false (issue #130): off, the guardrail corrects only an end the pass pushed over (guardrail.ts correct). */
  clipBaseline: boolean;
  /** BeginArgs.tone_mode ?? the intent's ?? "set" (Phase 10 R3; pass0.ts, look-brief.ts). */
  toneMode: ToneMode;
  mode: "converge" | "variants";
  maxPasses: number;
  limits: Limits;
  decay: readonly number[];
  longEdge: number;
  /** BeginArgs.measure_long_edge (issue #168): every render is exported and measured at it; null, at longEdge. */
  measureEdge: number | null;
  quality: number;
  /** The photo selected at lr_begin_session. Converge mode edits it; Variants mode copies it and leaves it alone. */
  master: Target;
  /** Variants mode: the copies, in the order A, B, C. */
  variants: Target[];
  picked: VariantId | null;
  /**
   * Variants mode: false until lr_begin_session made every copy and ran its pass 0; until then the
   * session only reads and reverts. Converge mode: true (a failed pass 0 still allows steps).
   */
  ready: boolean;
  /** The photo the last operation worked on (what Lightroom has selected, as far as the session knows). */
  active: Target;
  snapshot: { name: string; id: string };
  startSettings: CanonicalSettings;
  /** The mask table before the session (its fingerprint): a revert must bring it back too. */
  startMasks: string;
  /** The five crop keys before the session (params cropKeys, issue #115): a revert must bring the crop back too. */
  startCrop: Record<string, number>;
  /** How AI masks were last made (ai-masks.ts): the table route, or LrDevelopController after it failed. */
  aiRoute: "table" | "dc" | null;
  /** An update_ai_settings whose result Lightroom has not shown yet (ai-update.ts, D16): while set, the session writes, exports, renders and reverts nothing (io.ts). */
  aiPending: AiPending | null;
  /** What the last AI mask wait saw, until a failure log entry takes it (ai-update.ts, io.ts failed; issue #123). */
  aiTrace: AiTrace | null;
  /** Why the engine itself ended the session (ai-revert.ts autoRevert: a dialog, or a Lightroom restart); the manager then closes it. */
  endedByEngine: string | null;
  regions: RegionState[];
  /** Each pass's render, in memory (renders.ts, issue #407). */
  renders: RenderStore;
  /** The user's slider moves the AI has not been told of yet (user-moves.ts). */
  moves: UserMove[];
  /** Phase 10 row 8: the reference photos measured at begin (references.ts), or null. */
  references: ReferenceSet | null;
  files: SessionLogFiles;
  log: SessionLogData;
  /** The photo's EXIF from get_context at lr_begin_session, for the HUD (a copy shares its master's file). */
  exif: { iso: unknown; shutter: unknown; aperture: unknown; lens: unknown };
  /** What the running operation works on, for the HUD's stages; null between operations. */
  work: Work | null;
  /** The note the HUD shows once the running operation is over (e.g. after a pick from the HUD). */
  idleNote: string | null;
  /** An Abort from the HUD or the menu (PHASE5_PLAN decision 3): while set, writes and exports are refused. */
  abort: UserEnd | null;
  /** Who picked the copy (Variants mode): lr_select_variant, the HUD or the menu. */
  pickedBy: "ai" | UserSource | null;
  /** A HUD Pick answered and queued but not yet made (an Accept after it counts on it). */
  pendingPick: VariantId | null;
  notices: HudNotice[];
  /** approve_each_pass (approval.ts): the last pass the user approved, of which photo, by whom. */
  approval: { target: TargetId; pass: number; by: ApprovalBy; at: string } | null;
  /** While a step waits for an approval (approval.ts): what ended the wait, and how to end it. */
  approvalWait: ApprovalWait | null;
};

/**
 * An AI update Lightroom has not answered (ai-update.ts, D16). It stays until a read shows the entry's digest
 * or ErrorReason (or the entry gone), Lightroom reports the update failed, or Lightroom restarts.
 */
export type AiPending = {
  since: string;
  kind: string;
  /** The pass's photo and entry: what a read checks, and what a revert after a restart takes out (ai-revert.ts). */
  job: AiJob;
  /** hello's process_started_at when the update was sent: another one at a reconnect is a Lightroom restart (restart.ts). */
  process: string | null;
  /** No result within the wait (LIGHTROOM_STUCK): writes stay refused until the result shows, an abandon or a restart (D16, ai-update.ts settlePending). */
  stuck: boolean;
  /** Lightroom's update was over with no result (AI_MASK_FAILED): nothing is read either, until a restart (ai-update.ts). */
  failed?: true;
};

/** What ends a step's wait for an approval; the strongest seen before the step resumes wins (approval.ts). */
export type ApprovalWake = "approved" | "accept" | "abort";
export type ApprovalWait = { why: ApprovalWake | "timeout" | null; wake(why: ApprovalWake): void };

/** The photo and pass an operation works on (pass null: not a pass, e.g. a probe or a preview). */
export type Work = { target: Target; pass: number | null; note?: string };

/** The folder a dependency names: itself, or what its function gives now. */
export function folderOf(dir: string | (() => string)): string {
  return typeof dir === "function" ? dir() : dir;
}

/** A new target record, with nothing rendered or stepped yet. */
export function newTarget(fields: Omit<Target, "passes" | "endReason" | "last" | "patchGeometry" | "known" | "held" | "slopes">): Target {
  return { ...fields, passes: 0, endReason: null, last: null, patchGeometry: null, known: null, held: new Map(), slopes: new Map() };
}
