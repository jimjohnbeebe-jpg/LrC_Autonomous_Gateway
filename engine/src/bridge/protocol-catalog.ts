// Payloads and result schemas of plugin 1.5.0's catalog commands (GitHub issue #218; plugin\LrC-AVG.lrplugin\
// CollectionEdit.lua, CollectionTree.lua, Folders.lua, KeywordEdit.lua and Metadata.lua set_color_label), kept apart from
// protocol-results.ts by size; protocol.ts merges both into COMMANDS. Lua writes an empty table as [], so no
// schema below requires a non-empty table to be an object.

import { z } from "zod";

/** One entry of a findPhotos search descriptor (engine\src\library\search.ts builds them); protocol.ts re-exports it. */
export type SearchCriterion = { criteria: string; operation: string; value: string | number | boolean; value2?: string };

/** Any of `entries` matches (issue #309): one entry of search_photos' criteria (Library.lua searchDescriptor). */
export type CriteriaUnion = { combine: "union"; entries: SearchCriterion[] };

/** A collection as create_collection describes it (Transfer.describeCollection). */
const collection = { local_id: z.number(), name: z.string(), set_path: z.string().optional(), smart: z.boolean(), photo_count: z.number() };

/** With `search_description` for a smart collection (CollectionEdit.describe). */
const described = z.object({ ...collection, search_description: z.unknown().optional() });
/** What makes a deleted collection again (CollectionEdit.before): member_uuids of a regular one, search_description of a smart one. */
const before = described.extend({ member_uuids: z.array(z.string()).optional(), members_truncated: z.boolean().optional() });

export type MarkField = "rating" | "flag" | "label";
/** Marks by kind, in the plugin's values; label_text: the label's text. */
export type OwnMarks = { rating?: number | string; flag?: number | string; label?: number | string; label_text?: string };
/** One mark to take back (MarksUndo.lua). */
export type UndoMark = { field: MarkField; left: number | string; left_text?: string; to: number | string; to_text?: string };
const markValue = z.union([z.number(), z.string()]);
const markWritten = {
  uuid: z.string().min(1),
  filename: z.string().optional(),
  before: markValue,
  after: markValue.optional(),
  /** A label's text (issue #418). */
  before_text: z.string().optional(),
  after_text: z.string().optional(),
  status: z.literal("already_marked").optional(),
  write_error: z.string().optional(),
  after_error: z.string().optional(),
};

export type CatalogPayloads = {
  /** "red" ... "purple" or "none" (Metadata.lua setColorLabel). */
  set_color_label: { photo_uuid: string; label: string };
  /** Issue #404 (Marks.lua): value as set_rating's rating, set_flag's flag or set_color_label's label; written only on a photo without such a mark. */
  fill_mark: { photo_uuid: string; field: MarkField; value: number | string };
  /** Issue #419 (Marks.lua): as fill_mark, on a photo without any mark; `own`: the marks LrC-AVG made in the same cull, which do not count. */
  mark_unmarked: { photo_uuid: string; field: MarkField; value: number | string; own?: OwnMarks };
  /** Issue #418 (MarksUndo.lua): each mark that still holds `left` goes back to `to`; refused with wrong_catalog when another catalog than `catalog` is open. */
  undo_marks: { photo_uuid: string; catalog: string; marks: UndoMark[] };
  /** The search descriptor's entries, intersected; set_path as create_collection's. */
  create_smart_collection: { name: string; set_path: string[]; criteria: SearchCriterion[] };
  delete_collection: { collection_id: number };
  /** Issue #309: the collection, with a smart one's rules. */
  get_collection: { collection_id: number };
  /** Issue #309 (CollectionTree.lua): at least one of new_name (one level), parent_path (an existing set's path, "" for the top level) and criteria. expect_rules, with criteria: the search_description get_collection gave, refused with collection_changed when it is no longer that. */
  edit_collection: { collection_id: number; new_name?: string; parent_path?: string; criteria?: SearchCriterion[]; expect_rules?: unknown };
  /** Issue #309 (CollectionTree.lua): the set at that path and, with delete_contents, everything in it. */
  delete_collection_set: { path: string; delete_contents: boolean };
  /** limit 1-500. */
  list_folders: { offset: number; limit: number };
  /** A keyword path; new_name one level. */
  rename_keyword: { path: string; new_name: string };
  /** Issue #309 (KeywordEdit.lua). */
  keyword_synonyms: { path: string };
  /** `expect`: the list `synonyms` was computed from; refused (synonyms_changed) when it differs now. */
  set_keyword_synonyms: { path: string; expect: string[]; synonyms: string[] };
  /** With photos: the uuids of the photos holding a keyword of the subtree too. */
  keyword_subtree: { path: string; photos: boolean };
  /** Issue #376 (KeywordMove.lua): at least one of parent_path ("" for the top level) and include_on_export. */
  edit_keyword: { path: string; parent_path?: string; create_parents?: boolean; include_on_export?: boolean };
  /** Row 9 (PluginMetadata.lua): fields of PLUGIN_FIELDS, each a string; "" clears it. */
  set_plugin_metadata: { photo_uuid: string; fields: Record<string, string> };
  get_plugin_metadata: { photo_uuid: string };
  /** Issue #403 (Locks.lua): the photo locked against AI edits; there is no command that unlocks. */
  lock_photo: { photo_uuid: string };
  /** Issue #309 (Rotate.lua): a quarter turn; turns: { [orientation before]: orientation after } (library\rotation.ts). */
  rotate_photo: { photo_uuid: string; direction: "left" | "right"; turns: Record<string, string> };
  /** Issue #309 (SmartPreviews.lua). */
  smart_preview: { photo_uuid: string; action: "status" | "build" } | { photo_uuid: string; action: "remove"; confirm: true };
  /** Issue #309 (CatalogInfo.lua). */
  get_catalog_info: Record<string, never>;
  /** Issue #354 (CatalogGuard.lua): the user's list of approved catalogs and whether the open one is on it. try_list, for the check only: a second list on top of it for `seconds` (0-60; 0 ends it), so it can only refuse more. */
  catalog_guard: { try_list?: string; seconds?: number };
  /** Issue #309 (Publish.lua): the services, a service's collections, or with collection_id too that collection's photos. */
  get_publish_status: { service_id?: number; collection_id?: number; offset: number; limit: number };
  /** Issue #377 (PublishNow.lua): whether publishing is on, the names, this Lightroom's last publish of it; with `location` also what is known of GPS. */
  publish_info: { service_id: number; collection_id: number; location?: boolean };
  /** Issue #377: starts the publish and answers at once; publishing_off unless the user turned it on. */
  publish_now: { service_id: number; collection_id: number };
  /** Issue #398 (EditIn.lua): the user's approved programs, and the photo's file. */
  edit_in_info: { photo_uuid: string };
  /** Issue #398: Lightroom's Edit in Photoshop on the raw open in Develop; answers before Photoshop has it. */
  edit_in_photoshop: { photo_uuid: string };
  /** Issue #309 group 4 (Audit.lua): limit 1-1000, seconds 1-20; `watch` (params\mask-ops.ts aiWatch) with ai_masks. */
  audit_photos: { offset: number; limit: number; seconds: number; reads: AuditRead[]; watch?: Record<string, unknown> };
  /** Issue #309 group 4 (Writes.lua): what became of these commands, sent with `keep` (client.ts); at most 200 ids. */
  write_status: { ids: string[] };
};

/** The facts audit_photos can read; path the original's path (original gives it for a missing file), rights gives copyright and usage_terms, ai_masks ai_pending and ai_failed. */
export type AuditRead = "original" | "path" | "smart_preview" | "rights" | "alt_text" | "gps" | "ai_masks";

/** One thing open in Lightroom's panels (Sources.lua describe). */
const openSource = z.object({ kind: z.string(), id: z.number().optional(), name: z.string().optional(), set_path: z.string().optional(), smart: z.boolean().optional(), path: z.string().optional(), error: z.string().optional() });
const viewFilter = z.record(z.string(), z.unknown());
/** Issue #358: what is on the user's screen; `uuids`, at most 500 of the selected ones; `filter`, the Library filter over it. */
const viewState = z.object({ module: z.string().optional(), sources: z.array(openSource), active: z.string().optional(), uuids: z.array(z.string()), selected_count: z.number(), filter: viewFilter.optional() });
const fact = z.boolean().optional();
/** CatalogGuard.lua state(): `limited`, a list is in force; `allowed`, the open catalog may be changed; `problem`, why the list cannot be used (nothing may be changed then). */
const catalogGuard = z.object({ path: z.string().optional(), limited: z.boolean(), allowed: z.boolean(), catalogs: z.array(z.string()), problem: z.string().optional() });
export type CatalogGuardState = z.infer<typeof catalogGuard>;
/** One photo's facts; one that could not be read is left out. `unreadable`: Lightroom gave not even its uuid. */
const auditPhoto = z.object({
  uuid: z.string().min(1).optional(),
  filename: z.string().optional(),
  copy_name: z.string().optional(),
  virtual_copy: fact,
  video: fact,
  unreadable: fact,
  original: fact,
  path: z.string().optional(),
  smart_preview: z.enum(["present", "absent"]).optional(),
  copyright: fact,
  usage_terms: fact,
  alt_text: fact,
  gps: fact,
  ai_pending: z.number().optional(),
  ai_failed: z.number().optional(),
});
export type AuditPhoto = z.infer<typeof auditPhoto>;

const smartPreviewState = z.enum(["present", "absent", "unknown", "unsupported_video"]);

/** The plugin's private metadata fields (plugin\LrC-AVG.lrplugin\MetadataDefinition.lua), every one "" for none. */
/** Issue #376 (KeywordMove.lua): `children`, direct ones; `photo_count`, photos holding this keyword itself. */
const keywordState = z.object({ path: z.string(), include_on_export: z.boolean(), children: z.number(), photo_count: z.number() });
const pluginFields = z.object({ aiScore: z.string(), aiReason: z.string(), avgSession: z.string(), avgLook: z.string(), avgDate: z.string() });


export const CATALOG_RESULTS = {
  // Whether the photo was locked before, and is now.
  lock_photo: z.object({
    uuid: z.string().min(1),
    filename: z.string().optional(),
    before: z.boolean(),
    after: z.boolean().optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  // The label's name before and after; not written when the photo already held it.
  set_color_label: z.object({
    uuid: z.string().min(1),
    filename: z.string().optional(),
    before: z.string(),
    after: z.string().optional(),
    /** Issue #418: the label's text. */
    before_text: z.string().optional(),
    after_text: z.string().optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  mark_unmarked: z.object({
    ...markWritten,
    /** With already_marked: all the photo's marks. */
    marks: z.object({ rating: z.number(), flag: z.number(), label: z.string() }).optional(),
  }),
  undo_marks: z.object({
    uuid: z.string().min(1),
    filename: z.string().optional(),
    marks: z.array(z.object({ field: z.enum(["rating", "flag", "label"]), status: z.enum(["restored", "already", "changed_since"]), before: markValue, after: markValue.optional(), before_text: z.string().optional(), after_text: z.string().optional() })),
    status: z.literal("already_marked").optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  // status already_marked: the photo keeps `before`, another value than the one asked for; nothing was written.
  fill_mark: z.object(markWritten),
  create_smart_collection: z.object({ ...collection, created: z.boolean() }),
  delete_collection: z.object({ before, deleted: z.boolean() }),
  get_collection: described,
  edit_collection: z.object({ before: described, after: described.optional(), write_error: z.string().optional(), after_error: z.string().optional() }),
  // `sets`: the paths of the set and the sets in it; `by_hand`: those create_collection cannot make again; `remaining`: what the read-back still found, absent when it failed (after_error).
  delete_collection_set: z.object({
    path: z.string(),
    sets: z.array(z.string()),
    by_hand: z.array(z.string()),
    collections: z.array(before),
    remaining: z.object({ collections: z.array(z.number()), sets: z.array(z.string()) }).optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  list_folders: z.object({
    count: z.number(),
    folders: z.array(z.object({ path: z.string(), name: z.string(), depth: z.number(), photo_count: z.number() })),
  }),
  rename_keyword: z.object({
    before: z.string(),
    after: z.string().optional(),
    after_error: z.string().optional(),
    photo_count: z.number(),
    write_error: z.string().optional(),
  }),
  keyword_synonyms: z.object({ path: z.string(), synonyms: z.array(z.string()) }),
  set_keyword_synonyms: z.object({
    path: z.string(),
    before: z.array(z.string()),
    after: z.array(z.string()).optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  keyword_subtree: z.object({ paths: z.array(z.string()), uuids: z.array(z.string()).optional(), photo_count: z.number().optional() }),
  edit_keyword: z.object({
    before: keywordState,
    after: keywordState.optional(),
    after_error: z.string().optional(),
    created: z.array(z.string()),
    write_error: z.string().optional(),
  }),
  set_plugin_metadata: z.object({
    uuid: z.string().min(1),
    filename: z.string().optional(),
    before: pluginFields,
    after: pluginFields.optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  get_plugin_metadata: z.object({ uuid: z.string().min(1), filename: z.string().optional(), fields: pluginFields, edit_protected: fact }),
  // Orientation codes; the turn is made once, whatever is read back.
  rotate_photo: z.object({
    uuid: z.string().min(1),
    filename: z.string().optional(),
    before: z.string(),
    after: z.string().optional(),
    write_error: z.string().optional(),
    after_error: z.string().optional(),
  }),
  smart_preview: z.object({
    uuid: z.string().min(1),
    filename: z.string().optional(),
    copy_name: z.string().optional(),
    path: z.string().optional(),
    before: smartPreviewState,
    after: smartPreviewState.optional(),
    original: z.enum(["online", "offline", "unknown"]),
    refused: z.enum(["unsupported_video", "original_offline", "original_unknown", "status_unknown", "busy"]).optional(),
    result: z.string().optional(),
    detail: z.string().optional(),
    write_error: z.string().optional(),
  }),
  // Issue #326 (Sources.lua). `kind` is the plugin's list; a string, so that a newer plugin's kind is no error.
  get_active_sources: z.object({
    selected_count: z.number(),
    sources: z.array(openSource),
    // Issue #375 (ViewFilter.lua; absent from an older plugin): catalog:getCurrentViewFilter()'s fields that hold a value.
    filter: viewFilter.optional(),
    filter_error: z.string().optional(),
  }),
  set_view_filter: z.object({ before: viewFilter, after: viewFilter.optional(), after_error: z.string().optional(), write_error: z.string().optional(), list: z.enum(["changed", "unchanged", "moving"]).optional(), on_show: z.number().optional() }),
  show_photos: z.object({
    before: viewState,
    after: viewState,
    // Only with uuids. put_back: none of them could be shown, and whether the user's view was put back.
    shown: z.array(z.string()).optional(),
    hidden: z.array(z.object({ uuid: z.string(), filename: z.string().optional(), why: z.enum(["collapsed_stack", "not_showing"]) })).optional(),
    // With hidden photos: the Library filter where they were last looked for, and whether that was All Photographs. An older plugin sends neither.
    filter: viewFilter.optional(),
    filter_error: z.string().optional(),
    searched_all: z.boolean().optional(),
    // The user's source was opened again, which turned their filter off: whether it is on again.
    filter_back: z.boolean().optional(),
    filter_back_error: z.string().optional(),
    selected: z.boolean().optional(),
    put_back: z.boolean().optional(),
    // The Library was put in the grid first; without a view of its own it stays there.
    to_grid: z.boolean().optional(),
    switched: z.boolean().optional(),
    view_error: z.string().optional(),
    zoom_error: z.string().optional(),
    revealed: z.string().optional(),
    reveal_error: z.string().optional(),
  }),
  quick_collection_photos: z.object({ sent: z.array(z.string()), not_found: z.array(z.string()), write_error: z.string().optional(), returned: z.string().optional() }),
  catalog_guard: catalogGuard,
  get_catalog_info: z.object({
    guard: catalogGuard.optional(),
    path: z.string().min(1),
    platform: z.string(),
    record_history: z.boolean().optional(),
    // What the plugin looked for and found or not; the list itself is mcp\lightroom-support.ts (issue #394). A later plugin may leave it out.
    features: z.array(z.object({ feature: z.string(), tools: z.string(), available: z.boolean(), reason: z.string().optional() })).optional(),
  }),
  // One of the three lists, by what was asked. A row's `unavailable`: Lightroom could not read it, or what is in it.
  get_publish_status: z.object({
    count: z.number(),
    services: z.array(z.object({ service_id: z.number().optional(), name: z.string().optional(), unavailable: z.boolean().optional() })).optional(),
    collections: z.array(z.object({ collection_id: z.number().optional(), path: z.string().optional(), unavailable: z.boolean().optional() })).optional(),
    photos: z
      .array(z.object({ uuid: z.string().optional(), filename: z.string().optional(), status: z.enum(["never_published", "edited", "unchanged", "removed", "unavailable"]), publish_count: z.number().optional() }))
      .optional(),
  }),
  publish_info: z.object({
    allowed: z.boolean(),
    service: z.string().optional(),
    collection: z.string().optional(),
    plugin_id: z.string().optional(),
    run: z.object({ state: z.enum(["running", "finished", "failed"]), seconds: z.number() }).optional(),
    location_removed: z.boolean().optional(),
    with_location: z.number().optional(),
    location_unread: z.number().optional(),
  }),
  publish_now: z.object({ status: z.literal("started") }),
  edit_in_info: z.object({
    editors: z.array(z.object({ name: z.string(), path: z.string(), exists: z.boolean() })),
    invalid: z.array(z.object({ entry: z.string(), reason: z.string() })),
    photo: z.object({ path: z.string().min(1), file_format: z.string().optional(), filename: z.string(), copy_name: z.string().optional() }),
  }),
  edit_in_photoshop: z.object({ status: z.literal("sent") }),
  /** Only the commands the plugin still remembers: it forgets them when Lightroom restarts. */
  write_status: z.object({ commands: z.array(z.object({ id: z.string(), name: z.string(), state: z.enum(["running", "answered", "failed"]), code: z.string().optional(), write_error: z.string().optional(), refused: z.string().optional(), status: z.string().optional() })) }),
  audit_photos: z.object({ catalog_path: z.string(), count: z.number(), photos: z.array(auditPhoto) }),
} as const;
