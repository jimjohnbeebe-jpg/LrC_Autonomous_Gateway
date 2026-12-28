// Result schemas of the Develop parity commands (issue #214; plugin DevelopTools.lua, Snapshots.lua, Copies.lua),
// merged into COMMANDS by protocol.ts. Each answers for one photo, named by photo_uuid. It imports nothing from
// protocol-results.ts, which sits in a known import cycle with protocol.ts (.dependency-cruiser-known-violations.json).

import { z } from "zod";

/** A getDevelopSettings() table as the plugin sends it (protocol-results.ts sdkSettingsSchema). */
const sdkSettingsSchema = z.record(z.string(), z.unknown());
/** Lua sends an empty table as [] (Json.lua). */
const values = z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? {} : v), z.record(z.string(), z.unknown()));
const snapshot = z.object({ id: z.string(), name: z.string() });
/** One photo through DevelopTools.lua: its outcome, the snapshot taken before a change, and the settings after. */
/** Written without opening the photo in Develop (issue #394); an older plugin does not say. */
const direct = z.boolean().optional();
const developAnswer = {
  uuid: z.string(),
  reason: z.string().optional(),
  snapshot: snapshot.optional(),
  read_back: sdkSettingsSchema,
  ms: z.number(),
};

const panelStatus = z.enum(["applied", "unchanged", "skipped", "failed"]);
/** Lua's empty table may arrive as {}. */
const spots = z.preprocess((v) => (typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 0 ? [] : v), z.array(sdkSettingsSchema));

/** The Reflection Removal panel (LrDevelopController.getReflectionRemovalPanelState) as Reflection.lua reads it; a field Lightroom left out is absent. */
const reflectionPanel = z.object({ on: z.boolean().optional(), amount: z.number().optional(), quality: z.string().optional(), enabled: z.boolean().optional(), supported: z.boolean().optional() });
const enhancePanel = z.object({ raw_details: z.boolean(), super_resolution: z.boolean(), denoise: z.boolean() });
/** A panel's plain fields under Lightroom's own names. */
const plainPanel = values.optional();

export const DEVELOP_RESULTS = {
  apply_auto: z.object({
    ...developAnswer,
    status: z.enum(["applied", "unchanged", "skipped", "failed"]),
    /** Each part asked for: tone, white_balance. */
    parts: z.record(z.string(), z.string()).optional(),
  }),
  /** "unchanged": the settings read as before; mcp\tools-develop.ts resetDevelop judges both against read_back. */
  reset_develop: z.object({ ...developAnswer, status: z.enum(["reset", "unchanged", "skipped", "failed"]) }),
  set_process_version: z.object({
    ...developAnswer,
    status: z.enum(["changed", "unchanged", "skipped", "failed"]),
    /** LrDevelopController.getProcessVersion() before and after: "Version 1" .. "Version 6". */
    previous: z.string().optional(),
    actual: z.string().optional(),
  }),
  // Issue #217 row 1 (MaskClean.lua): "unchanged" when the settings read back as before; its snapshot is then deleted again.
  delete_empty_masks: z.object({ ...developAnswer, status: z.enum(["deleted", "unchanged"]) }),
  // Issue #217 (MaskControl.lua): getValue of every param named, before and after; `written`: the params it set; `index`: the swatch touched.
  mask_controller: z.object({ uuid: z.string(), mask_id: z.string(), before: values, after: values, written: z.array(z.string()), index: z.number().optional(), settled: z.boolean(), ms: z.number() }),
  list_snapshots: z.object({
    uuid: z.string(),
    snapshots: z.array(z.object({ id: z.string(), name: z.string(), id_global: z.string().optional() })),
  }),
  delete_snapshot: z.object({ uuid: z.string(), snapshot_id: z.string() }),
  // Decisions D1-D3 of epic #207 (DevelopTools.lua setSettings, undoLastStep; Remove.lua).
  set_develop_settings: z.object({ ...developAnswer, status: z.enum(["set", "skipped", "failed"]), direct }),
  /** changed_since: the SDK keys no longer as expected; nothing was written then. */
  set_approved_settings: z.object({ ...developAnswer, status: z.enum(["set", "changed_since", "skipped", "failed"]), changed_since: z.array(z.string()).optional(), direct }),
  // Issue #309 (LensBlur.lua, PointColors.lua, Spots.lua): "applied" says the stored settings changed; mcp\tools-develop-panels.ts judges them.
  set_lens_blur: z.object({ ...developAnswer, status: panelStatus, bokeh_before: z.string().optional(), bokeh: z.string().optional() }),
  /** Issue #356: the panel before and after the change; "unchanged" without a snapshot when it was as asked. */
  set_reflection_removal: z.object({ ...developAnswer, status: panelStatus, before: reflectionPanel.optional(), after: reflectionPanel.optional() }),
  /** Issue #422 (Enhance.lua): what the Detail panel says is on; conflict: "denoise" when that is why the photo was skipped. */
  set_enhance: z.object({ ...developAnswer, status: panelStatus, before: enhancePanel.optional(), after: enhancePanel.optional(), conflict: z.string().optional() }),
  edit_point_colors: z.object({ ...developAnswer, status: panelStatus }),
  /** LrDevelopController.getAllSpots() as Lightroom gives it. */
  list_spots: z.object({ uuid: z.string(), spots }),
  /** spots: the list after the change, when it was read; acted: whether the spot read otherwise after an `act`. */
  edit_spot: z.object({ ...developAnswer, status: panelStatus, spots: spots.optional(), warning: z.string().optional() }),
  /** Issue #373 (People.lua). answered: Lightroom's callback ran; closed: the Remove tool was left; calm: Lightroom answers promptly again. */
  remove_people: z.object({ ...developAnswer, status: panelStatus, answered: z.boolean(), closed: z.boolean(), calm: z.boolean(), /** Lightroom itself said that it found nobody. */ nobody: z.boolean().optional() }),
  act_on_spot: z.object({ ...developAnswer, status: panelStatus, spots: spots.optional(), warning: z.string().optional(), acted: z.boolean().optional() }),
  undo_last_step: z.object({ undone: z.boolean(), can_undo: z.boolean(), /** Issue #403: photos the undo unlocked, locked again. */ locked_again: z.number().optional() }),
  redo_last_step: z.object({ redone: z.boolean(), can_redo: z.boolean() }),
  // Issue #309 (DevelopRange.lua): per slider asked for, Lightroom's range and value, or why it has none.
  get_develop_range: z.object({
    uuid: z.string(),
    ranges: z.array(z.object({ name: z.string(), parameter: z.string().optional(), min: z.number().optional(), max: z.number().optional(), value: z.number().optional(), error: z.string().optional() })),
  }),
  // Issue #347 (BatchProbe.lua). call_ms: the SDK call alone; locked: photos photo:isAvailableForEditing() refused, asked before the call; record_history: whether Lightroom records Develop History (16.1); error: what the call raised.
  batch_probe: z.object({ route: z.string(), photos: z.number(), call_ms: z.number(), total_ms: z.number(), locked: z.array(z.string()), record_history: z.boolean().optional(), error: z.string().optional() }),
  // Issues #355, #356 (EnhanceProbe.lua). call_ms: how long the call held the task; callback_ms: the last call's callback, once it ran.
  enhance_probe: z.object({ uuid: z.string(), call_ms: z.number().optional(), callback_ms: z.number().optional(), error: z.string().optional(), enhance: plainPanel, reflection: plainPanel, reflection_error: z.string().optional(), tool: z.string().optional() }),
  // ParityProbe.lua: each op answers its own fields. error: what Lightroom raised.
  parity_probe: z.looseObject({ ms: z.number(), error: z.string().optional() }),
  // Issue #350 (AiStatus.lua), in the order asked. `supported`: which of the calls this Lightroom has (lock and edits
  // 15.3, details 16.0), learnt from the photos found: all false when none was. available, needs_update: absent when not supported or not read; edits: absent before 16.0, and
  // empty while needs_update is true when Lightroom had only its cached status.
  ai_status: z.object({
    supported: z.object({ lock: z.boolean(), needs_update: z.boolean(), details: z.boolean() }),
    photos: z.array(
      z.object({
        uuid: z.string(),
        found: z.boolean(),
        available: z.boolean().optional(),
        needs_update: z.boolean().optional(),
        edits: z
          .preprocess((v) => (typeof v === "object" && v !== null && !Array.isArray(v) ? Object.values(v) : v), z.array(z.object({ name: z.string(), ok: z.boolean().optional(), has_update_button: z.boolean().optional(), is_supported: z.boolean().optional(), needs_internet: z.boolean().optional() })))
          .optional(),
        error: z.string().optional(),
      }),
    ),
    ms: z.number(),
  }),
  // Issue #309 (Upright.lua). wrote: the photo may have changed; computed: Lightroom gave a fresh Guided matrix; attempts: how often Guided was chosen.
  set_upright_guides: z.object({ ...developAnswer, status: z.enum(["set", "skipped", "failed"]), wrote: z.boolean().default(false), computed: z.boolean().default(false), attempts: z.number().optional() }),
  // Issue #324 (DevelopSession.lua). selection_restored: absent when no command moved the view. filter_restored (issue #467): only when the source was switched with a Library filter on.
  hold_view: z.object({ held: z.boolean() }),
  release_view: z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? {} : v), z.object({ selection_restored: z.boolean().optional(), filter_restored: z.boolean().optional() })), // Lua sends an empty table as []
  remove_photos: z.object({
    /** Absent when the selection was left on the photos on purpose, and from a plugin before issue #324. */
    selection_restored: z.boolean().optional(),
    /** As release_view's. */
    filter_restored: z.boolean().optional(),
    status: z.enum(["removed", "failed"]),
    reason: z.string().optional(),
    /** Where the photos were selected (issue #286); a plugin before that does not say. */
    source: z.enum(["folders", "all_photographs"]).optional(),
    removed: z.array(z.string()),
    not_removed: z.array(z.string()),
    /** uuids no photo in the catalog has. */
    missing: z.array(z.string()),
  }),
  copy_photo: z.object({
    uuid: z.string(),
    status: z.enum(["copied", "failed", "skipped"]),
    /** The new copy as Photos.describe reads it (create_virtual_copies' copies in protocol-results.ts). */
    copy: z.looseObject({ local_id: z.number(), uuid: z.string().optional(), copy_name: z.string().optional(), identity_ok: z.boolean(), /** Issue #403: still locked, or its source's lock taken off it. */ edit_protected: z.boolean().optional(), lock_released: z.boolean().optional() }).optional(),
    code: z.string().optional(),
    reason: z.string().optional(),
    /** As release_view's; absent too while the view is held. */
    filter_restored: z.boolean().optional(),
  }),
} as const;
