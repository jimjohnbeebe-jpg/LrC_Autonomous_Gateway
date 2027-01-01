// Bridge protocol between the engine and the Lightroom plugin (ARCHITECTURE section 3).
//
// One JSON object per line, UTF-8, in both directions:
//   engine -> plugin (port 8765, the plugin's receive socket): { id, type: "cmd", name, ts, token, payload }
//     `token` is the one the plugin writes at start to %USERPROFILE%\.lrc-avg\bridge_token; the plugin
//     refuses any command without it ("unauthorized"). Chosen by Jim 2026-09-26 [stated] after
//     Greptile's security finding on PR #14.
//   plugin -> engine (port 8766, the plugin's send socket):
//     { id, type: "res", name, ts, ok: true, payload }  or  { ..., ok: false, error: { code, message, recoverable } }
//     { id, type: "evt", name, ts, payload }
// Every inbound line is validated here with zod before the engine acts on it (rule 01-stack).
// The plugin side is plugin\LrC-AVG.lrplugin\Bridge.lua, Dispatch.lua (the handler table),
// Develop.lua, Preview.lua, Catalog.lua, Photos.lua, Library.lua (with KeywordTree.lua), Prefs.lua,
// Hud.lua (with hud-protocol.ts) and Masks.lua (with MaskProbe.lua).

import { z } from "zod";
import type { HudUpdatePayload } from "./hud-protocol.js";
import { DEVELOP_RESULTS } from "./protocol-develop.js";
import { CATALOG_RESULTS, type CatalogPayloads, type CriteriaUnion, type SearchCriterion } from "./protocol-catalog.js";
import { METADATA_RESULTS } from "./protocol-metadata.js";
import { PRESET_RESULTS, type PresetScope } from "./protocol-presets.js";
import { COMMAND_RESULTS } from "./protocol-results.js";

export const PROTOCOL_VERSION = 1;

export const bridgeErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string(),
  recoverable: z.boolean(),
});
export type BridgeErrorBody = z.infer<typeof bridgeErrorSchema>;

const envelopeBase = {
  id: z.string().min(1),
  name: z.string().min(1),
  ts: z.string().optional(),
};

export const responseSchema = z.object({
  ...envelopeBase,
  type: z.literal("res"),
  ok: z.boolean(),
  payload: z.unknown().optional(),
  error: bridgeErrorSchema.optional(),
});
export type ResponseEnvelope = z.infer<typeof responseSchema>;

export const eventSchema = z.object({
  ...envelopeBase,
  type: z.literal("evt"),
  payload: z.unknown().optional(),
});
export type EventEnvelope = z.infer<typeof eventSchema>;

export const inboundSchema = z.discriminatedUnion("type", [responseSchema, eventSchema]);
export type InboundEnvelope = z.infer<typeof inboundSchema>;

export type { CriteriaUnion, SearchCriterion } from "./protocol-catalog.js";

/** Every command the engine sends, by name, with the schema of its result (protocol-results.ts, protocol-metadata.ts, protocol-develop.ts, protocol-presets.ts, protocol-catalog.ts). */
export const COMMANDS = { ...COMMAND_RESULTS, ...METADATA_RESULTS, ...DEVELOP_RESULTS, ...PRESET_RESULTS, ...CATALOG_RESULTS };

export type CommandName = keyof typeof COMMANDS;
export type CommandResult<N extends CommandName> = z.infer<(typeof COMMANDS)[N]>;

/**
 * What the plugin's AI-mask guard reads (plugin 0.16.0, Pending.lua): the entries asked for, by their
 * CorrectionID, and the table's field names, which only the engine's params hold (rule 03; params\mask-ops.ts aiWatch).
 */
export type AiWatch = { ids: string[]; table: string; id: string; masks: string; digest: string; error: string; hold?: boolean };

/** A Point Color change as MaskControl.lua makes it: "set" writes `list` back (an undo); `max` refuses an add over it. */
export type SwatchOp = { param: string; action: "add" | "update" | "delete" | "clear" | "set"; index?: number; swatch?: Record<string, unknown>; list?: unknown[]; max?: number; tolerance?: number; /** Issue #427: how far off Lightroom may store these fields of an added swatch. */ loose?: Record<string, unknown> };

/** What the plugin checks a photo found by uuid against (Photos.lua); each field optional. */
export type PhotoExpect = { copy_name?: string; master_local_id?: number; is_virtual_copy?: boolean };

/**
 * The photo a command acts on. `target_uuid`: the selected photo, refused if another is selected.
 * `photo_uuid` (plugin 0.4.0): the photo with that uuid, selected or not, checked against `expect`;
 * the selection is not touched (Develop.lua target()). Not both.
 */
type Target = { target_uuid?: string; photo_uuid?: never; expect?: never } | { photo_uuid: string; expect?: PhotoExpect; target_uuid?: never };

/**
 * What tells the plugin that Lightroom is still loading a raw in Develop, so a write must wait (Develop.lua stillLoading;
 * params\pipeline.ts LOAD_WATCH): none of `filled` holds a number other than `unset`, and `profile` is not `rendered`.
 */
export type LoadWatch = { filled: string[]; unset: number; profile: string; rendered: string };

/** One LrDevelopController call on the selected spot (Spots.lua ACTS); `seconds`: how long its change may take. */
export type SpotAct = ({ call: "move"; side: "left" | "right"; up_down: "up" | "down"; x: number; y: number; source: boolean } | { call: "type"; type: string; gen_ai: boolean } | { call: "next" | "previous" | "refresh" }) & { seconds?: number };

export type CommandPayloads = {
  hello: { protocol: number; engine_version: string; load_watch?: LoadWatch };
  ping: { nonce?: string };
  get_context: Target;
  get_settings: Target;
  /** `put_back` (plugin 0.19.0): values the photo held before, let through to a photo whose original is missing (Develop.lua applySettings). */
  apply_settings: Target & { settings: Record<string, unknown>; history_name: string; put_back?: boolean };
  /** As apply_settings, through catalog:applyDevelopSettings with AI updates on (Lightroom 16, issue #274): the photo's AI masks are computed when it answers. */
  apply_settings_ai: Target & { settings: Record<string, unknown>; history_name: string };
  /** long_edge in pixels; quality 0-100 (the plugin converts it to the export setting's scale). */
  export_preview: Target & { long_edge: number; quality: number };
  /** Issue #216: Lightroom's cached preview of at least long_edge (it may be larger, and stale), written as a file like export_preview. */
  thumbnail_preview: Target & { long_edge: number };
  create_snapshot: Target & { name: string };
  /** restore_view (issue #214, Snapshots.lua): the photo made active in Develop, then the module, sources and selection put back; else Lightroom stays in Develop. */
  /** put_back (issue #403, Locks.lua), here, on delete_snapshot and on mask_controller: the engine takes its own change back, which a lock set meanwhile does not stop. */
  apply_snapshot: Target & { snapshot_id: string; restore_view?: boolean; put_back?: true };
  /** target_uuid is required here: the selected photo must be the master (PRD section 6.6 step 1). 2-4 names, each "AVG …". */
  create_virtual_copies: { target_uuid: string; names: string[] };
  /** Refused with identity_mismatch when the photo found differs from a field given in `expect`. in_develop (issue #309, DevelopSession.selectPhoto): opened in Develop, through its own folder when the source shown does not hold it; for the checks. */
  select_photo: { uuid: string; expect?: PhotoExpect; in_develop?: true };
  /** max: how many photos to describe, 1-500 (the plugin's default 100). Refused with no_target_photo when none is selected. */
  /** offset and light (issue #401): a further page; each photo's capture time, exposure, flag and whether it is a video. */
  get_selection: { max?: number; offset?: number; light?: true };
  /** Issue #324 (DevelopSession.lua): from hold_view on, the commands that move the view keep the one the first of them found; release_view puts it back, once. */
  /** Issue #326 (Sources.lua): what the user has open in Lightroom; works with no photo selected. */
  get_active_sources: Record<string, never>;
  /** Issue #358 (ShowPhotos.lua): at least one; reveal: one slider's controller names, tried in turn. */
  show_photos: {
    uuids?: string[];
    /** Not with uuids: nothing stays selected. */
    select_none?: true;
    source?: { kind: "all_photographs" | "quick_collection" | "previous_import" } | { kind: "collection"; id: number } | { kind: "folder"; path: string };
    view?: "grid" | "loupe" | "compare" | "survey" | "develop" | "before_after";
    zoom?: "fit" | "fill" | "100";
    reveal?: string[];
  };
  /** Issue #374 (QuickCollection.lua), Lightroom 16.1: 1-500 uuids; remove: true takes them out. */
  quick_collection_photos: { uuids: string[]; remove: boolean };
  /** Issue #375 (ViewFilter.lua): at least one; filter: catalog:setViewFilter's fields; show_bar: Lightroom 16.1. */
  set_view_filter: { filter?: Record<string, unknown>; show_bar?: boolean };
  /** Issue #370 (ViewFilter.lua): limit 1-500. */
  get_filmstrip: { offset: number; limit: number };
  hold_view: { hold_id: string };
  release_view: { hold_id: string };
  /** The criteria intersected; with `collection_id`, only that collection's photos; with `folder` (plugin 0.22.0, a full path), only that folder's. limit 1-500. */
  search_photos: { criteria: Array<SearchCriterion | CriteriaUnion>; collection_id?: number; folder?: string; include_subfolders?: boolean; offset: number; limit: number; light?: true };
  list_collections: Record<string, never>;
  /** query: only paths that contain it, case aside. limit 1-500. refresh: walk the tree again, not the plugin's last walk (kept 120 s). */
  list_keywords: { query?: string; offset: number; limit: number; refresh?: boolean; details?: boolean };
  /** rating 0-5, 0 clears it. Refused with unknown_photo when no photo has the uuid. */
  set_rating: { photo_uuid: string; rating: number };
  /** Keyword names or paths (library\keywords.ts); at least one between add and remove. */
  set_keywords: { photo_uuid: string; add: string[]; remove: string[] };
  /** Issue #331 (Library.lua replaceKeywords): the photo ends up with exactly these; an empty list clears it. */
  replace_keywords: { photo_uuid: string; keywords: string[]; confirm: true };
  /** A position in decimal degrees, or clear: true to remove it; altitude in meters and direction in degrees (issue #352), or their clear_*; what is left out stays. At least one. */
  set_gps: { photo_uuid: string; latitude?: number; longitude?: number; clear?: true; altitude?: number; clear_altitude?: true; direction?: number; clear_direction?: true };
  /** Plugin 0.22.0 (Metadata.lua): the pick flag, 1 picked, 0 none, -1 rejected. */
  set_flag: { photo_uuid: string; flag: -1 | 0 | 1 };
  /** Plugin 0.22.0: at least one field; "" empties it. Plugin 1.5.0: any key of Metadata.lua TEXT_FIELDS and ACCESSIBILITY (library\metadata.ts TEXT_KEYS), and since issue #359 of EXTENDED and COPYRIGHT_STATE (EXTENDED_KEYS). */
  set_iptc: { photo_uuid: string } & { [key: string]: string };
  /** Issue #309 (MetadataPresets.lua). */
  list_metadata_presets: Record<string, never>;
  /** Issue #330: a new file `file` in `dir`, which must be called "Metadata Presets"; never over another file or a listed name. */
  create_metadata_preset: { dir: string; file: string; name: string; text: string };
  /** preset_id: only one the listing holds. */
  apply_metadata_preset: { photo_uuid: string; preset_id: string };
  /** Plugin 0.22.0: one photo's title, caption, headline, flag, keywords, gps and stack. expect_catalog (issue #309): refused with wrong_catalog when another catalog is open. */
  get_metadata: { photo_uuid: string; expect_catalog?: string };
  /** set_path: the collection sets, top level first; [] for the top level. */
  create_collection: { name: string; set_path: string[] };
  /** 1-500 uuids; remove: true takes them out. Refused with smart_collection for a smart collection. */
  collection_photos: { collection_id: number; uuids: string[]; remove: boolean };
  /** quality 1-100 (JPEG, JPEG XL, AVIF), lossless (JPEG XL), bit_depth 8 or 16 (PNG, TIFF, JPEG XL); long_edge, or width and height together, or neither (full size). */
  export_photo: {
    photo_uuid: string;
    format: "jpeg" | "png" | "tiff" | "jxl" | "avif" | "original";
    quality?: number;
    lossless?: boolean;
    bit_depth?: 8 | 16;
    long_edge?: number;
    width?: number;
    height?: number;
    /** Issue #327: the file is written without its GPS position; answered with the same field, which an older plugin lacks. */
    remove_location?: boolean;
    /** Issue #351: more LrExportSession settings, "LR_…" keys from an export preset (library\export-preset-settings.ts); the plugin has its own allow-list. */
    settings?: Record<string, string | number | boolean>;
  };
  /** An absolute file path; added in place. stack_with (plugin 1.9.0, issue #139): a photo's uuid; the file joins its stack, below it. metadata_preset, develop_preset (issue #353): an id and a uuid the listings hold; an empty one is refused before anything else (mcp\import-presets.ts asks so). */
  import_photo: { path: string; stack_with?: string; stack_position?: "above" | "below"; metadata_preset?: string; develop_preset?: string };
  get_prefs: Record<string, never>;
  /** Refused with bad_request when a field is unknown or of the wrong type (hud-protocol.ts). */
  hud_update: HudUpdatePayload;
  /** Plugin 0.18.0: a Deck is connected to the engine (true) or not. */
  hud_deck: { connected: boolean };
  /** Plugin 0.11.0: the photo with that uuid, checked against `expect`; the selection is not touched. `watch`: plugin 0.16.0 (params\mask-ops.ts aiWatch). */
  update_ai_settings: { photo_uuid: string; expect?: PhotoExpect; request_id?: string; watch?: AiWatch };
  /** Plugin 0.12.0: on the selected photo, refused with target_mismatch unless it is target_uuid's; waits up to wait_seconds (1-15, default 12) for the mask after createNewMask; switches Lightroom to Develop. */
  create_ai_mask_dc: { target_uuid: string; subtype: string; wait_seconds?: number };
  probe_write_gate: Record<string, never>;
  /** Issue #309 (DevelopRange.lua): Lightroom's range and value per slider; switches to Develop, then puts the view back. */
  get_develop_range: { photo_uuid: string; params: Array<{ name: string; candidates: string[] }> };
  clear_pending_ai: { photo_uuid: string };
  /**
   * Issue #347, a spike (BatchProbe.lua), for the checks only: one batch write on photos this check made. route "photo": photo:applyDevelopSettings
   * on each, today's way; "catalog": catalog:applyDevelopSettings (SDK 16.0); "paste": the active photo's settings copied, then
   * catalog:pasteSettings. source_uuid: the photo copied from ("paste"). 1-100 photos, history_name "AVG …".
   */
  batch_probe: { route: "photo" | "catalog" | "paste"; photo_uuids: string[]; settings?: Record<string, unknown>; history_name?: string; update_ai: boolean; replace_masks?: boolean; source_uuid?: string };
  /** Issues #355, #356, a spike (EnhanceProbe.lua), for the checks only: at most one call of the Enhance or Reflection Removal panel on the photo active in Develop, and what both panels then say. */
  enhance_probe: { photo_uuid: string; act?: { call: "enhance" | "remove_panel" | "reflection" | "reflection_amount" | "reflection_quality"; name?: "denoise" | "rawDetails" | "superRes"; value?: boolean; amount?: number; quality?: string } };
  /** The parity run's probes, a spike (ParityProbe.lua), for the checks only: one SDK call the plugin does not make yet, named by `op`, and what came of it. */
  parity_probe: { op: string; photo_uuid?: string } & Record<string, unknown>;
  /** Issue #350 (AiStatus.lua): what Lightroom says of each photo's AI edits and lock; reads only. 1-100 photos. */
  ai_status: { photo_uuids: string[] };
  /** Plugin 1.1.0 (Denoise.lua): AI Denoise at `amount` 1-100 on the photo with that uuid, after a snapshot named snapshot_name ("AVG …"); switches Lightroom to Develop and selects the photo, then puts both back. */
  apply_denoise: { photo_uuid: string; amount: number; snapshot_name: string };
  /** Issue #214 (DevelopTools.lua): on the photo with that uuid, made active in Develop, then the view put back; snapshot_name "AVG …" taken before a change. */
  apply_auto: { photo_uuid: string; tone: boolean; white_balance: boolean; snapshot_name: string };
  /** `plain`: the photo is at its defaults as far as the engine checks them, so a Reset that changes nothing is tried twice, not three times. */
  reset_develop: { photo_uuid: string; confirm: true; snapshot_name: string; plain?: boolean };
  /** version "Version 1" .. "Version 6"; masked: the engine read masks on the photo, so a downgrade is skipped. */
  set_process_version: { photo_uuid: string; version: string; masked: boolean; confirm: true; snapshot_name: string };
  /** Issue #217 row 1 (plugin 1.6.0, MaskClean.lua): catalog:deleteAllEmptyMasks on the photo with that uuid, after a snapshot named snapshot_name ("AVG …"). */
  delete_empty_masks: { photo_uuid: string; snapshot_name: string };
  /** Issue #217 (MaskControl.lua): one mask's local_* values through LrDevelopController on the selected photo, open in Develop (params\mask-controller.ts builds them). values: issue #349, plain numbers; an older plugin ignores them, so `written` must name each. */
  mask_controller: { target_uuid: string; mask_id: string; curves?: Array<{ param: string; points: number[] }>; values?: Record<string, number>; swatches?: SwatchOp; read?: readonly string[]; expect?: Record<string, unknown>; put_back?: true };
  /** Issue #214 (Snapshots.lua). */
  list_snapshots: { photo_uuid: string };
  delete_snapshot: { photo_uuid: string; snapshot_id: string; put_back?: true };
  /** Issue #214 (Copies.lua): one virtual copy, named copy_name or by Lightroom; the selection put back. */
  copy_photo: { photo_uuid: string; copy_name?: string };
  /** Decision D1 of epic #207 (DevelopTools.lua): `settings` validated by params\sdk-passthrough.ts, written as history_name ("AVG …") on the photo made active in Develop; with `direct` (issue #394) without opening it, which an older plugin ignores. */
  set_develop_settings: { photo_uuid: string; settings: Record<string, unknown>; history_name: string; snapshot_name: string; direct?: boolean };
  /** Issue #309 group 3 (DevelopTools.lua setApproved): as above, but only in the catalog `expect_catalog` and while the photo's values of these keys are those of `expect`, compared in the write gate. */
  set_approved_settings: { photo_uuid: string; settings: Record<string, unknown>; expect: Record<string, unknown>; expect_catalog: string; history_name: string; snapshot_name: string; direct?: boolean };
  /** Issue #309 (LensBlur.lua): the controller writes in order, "on" first (params\develop-panels.ts lensBlurWrites). */
  set_lens_blur: { photo_uuid: string; snapshot_name: string; writes: Array<{ param: string; value: unknown }>; bokeh?: string; off?: { param: string; value: unknown }; stored?: { key: string; fields: Record<string, unknown>; focal?: { field: string; near: number; far: number } } };
  /** Issue #356 (Reflection.lua): the panel brought to this state, never blindly toggled; amount and quality only with active true, Adobe's defaults (100, preview) when turned on without them. */
  set_enhance: { photo_uuid: string; snapshot_name: string; option: "raw_details" | "super_resolution"; active: boolean };
  set_reflection_removal: { photo_uuid: string; snapshot_name: string; active: boolean; amount?: number | undefined; quality?: "preview" | "standard" | "best" | undefined };
  /** Issue #309 (PointColors.lua): the photo's own swatches; refused when Develop does not show `count` of them. */
  edit_point_colors: { photo_uuid: string; snapshot_name: string; /** One this engine took of the photo before: no new one is taken (an older plugin takes one). */ snapshot_id?: string; swatches: SwatchOp & { count: number } };
  /** Issue #309 (Spots.lua). expect: spot `index` as list_spots gave it; set: the fields to change; without it the spot is deleted. */
  list_spots: { photo_uuid: string };
  /** Issue #373 (People.lua): found, removed and the Remove tool closed again, all in one command. */
  remove_people: { photo_uuid: string; snapshot_name: string };
  edit_spot: { photo_uuid: string; snapshot_name: string; index: number; expect: Record<string, unknown>; set?: Record<string, unknown> };
  /** Issue #372: a command of its own, because edit_spot without `set` deletes, which a plugin from before `act` would do. */
  act_on_spot: { photo_uuid: string; snapshot_name: string; index: number; expect: Record<string, unknown>; act: SpotAct; snapshot_id?: string };
  /** Decision D2 (DevelopTools.lua): LrUndo.undo() once, when LrUndo.canUndo(); with photo_uuid, while that photo is active in Develop. */
  undo_last_step: { confirm: true; photo_uuid?: string };
  /** Issue #378 (DevelopTools.lua): LrUndo.redo() once, when LrUndo.canRedo(); photo_uuid as for the undo it takes back. */
  redo_last_step: { confirm: true; photo_uuid?: string };
  /** Issue #309 (Upright.lua): `settings`, then `mode` through LrDevelopController, then the wait for a fresh `transform` (params\upright.ts uprightWrite). */
  set_upright_guides: { photo_uuid: string; settings: Record<string, string | number>; mode: { param: string; value: number }; transform: string; history_name: string; snapshot_name: string };
  /** Decision D3 (Remove.lua): LrSelection.removeFromCatalog on exactly these photos (LrC 14.3+). */
  remove_photos: { photo_uuids: string[]; confirm: true };
  /** Issue #215 (Presets.lua): every preset Lightroom lists, and this plugin's checkpoints. */
  list_presets: Record<string, never>;
  /** One preset by getUuid() and scope, with its getSetting() table. */
  get_preset: { uuid: string; scope: PresetScope };
  /** applyDevelopPreset on the photo with that uuid, in a write gate named history_name ("AVG …"); never with its updateAISettings argument. */
  apply_preset: { photo_uuid: string; expect?: PhotoExpect; preset_uuid: string; scope: PresetScope; history_name: string; amount?: number };
  /** addDevelopPresetForPlugin(_PLUGIN, name, settings): refused when a checkpoint of that name exists. */
  create_checkpoint: { name: string; settings: Record<string, unknown> };
} & CatalogPayloads;
