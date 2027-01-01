// The MCP definitions of the catalog tools (tools-catalog.ts): lr_search_photos,
// lr_get_selected_photos, lr_list_collections, lr_list_keywords, lr_set_rating, lr_set_keywords and
// lr_set_gps.

import { z } from "zod";
import {
  DEFAULT_PAGE,
  FILE_TYPES,
  LABEL_VALUES,
  MAX_FILE_NAMES,
  MAX_KEYWORDS,
  MAX_KEYWORDS_WRITTEN,
  MAX_KEYWORD_LENGTH,
  MAX_KEYWORD_PATH_LENGTH,
  MAX_PAGE,
  MAX_PHOTOS,
  isCalendarDay,
  keywordKey,
  keywordLevels,
  nameKey,
  type LabelName,
} from "../library/index.js";
import { protectionMode } from "./fill-mark.js";
import type { ToolDef } from "./defs-shared.js";

const distinct = (list: readonly unknown[]): boolean => new Set(list).size === list.length;
/** The keywords trimmed and case-folded, so two spellings of one keyword compare equal. */
const keys = (list: readonly string[] | undefined): string[] => (list ?? []).map(keywordKey);

export const limit = z.number().int().min(1).max(MAX_PAGE).optional().describe(`how many to return, 1-${MAX_PAGE} (default ${DEFAULT_PAGE})`);
export const offset = z.number().int().min(0).optional().describe("how many to skip, for the next page (default 0)");
export const day = z.string().refine(isCalendarDay, "must be a calendar day, YYYY-MM-DD");
const exact = z.string().trim().min(1).max(200);
/** A collection named as lr_list_collections shows it: its name, or "Set / Subset / Name" (issue #218 row 7). */
export const collectionName = z.string().trim().min(1).max(1000);
export const COLLECTION_NAMES = 'its name, or "Set / Name" as lr_list_collections shows its set; a name that several collections share is refused with the candidates';
export const uuids = z
  .array(z.string().min(1))
  .min(1)
  .max(MAX_PHOTOS)
  .refine(distinct, "uuids must differ")
  .describe(`the photos' uuids, 1-${MAX_PHOTOS} (from lr_search_photos, lr_get_selected_photos or lr_get_active_photo_context)`);
export const keyword = z
  .string()
  .trim()
  .min(1)
  .max(MAX_KEYWORD_PATH_LENGTH)
  .refine((k) => keywordLevels(k) !== null, 'a keyword path cannot have an empty level ("A||B", "|A", "A|")')
  .refine((k) => (keywordLevels(k) ?? []).every((level) => level.length <= MAX_KEYWORD_LENGTH), `a keyword level has at most ${MAX_KEYWORD_LENGTH} characters`);
const keywords = z
  .array(keyword)
  .max(MAX_KEYWORDS_WRITTEN)
  .refine((list) => distinct(keys(list)), "keywords must differ, case aside")
  .optional();

/** A photo listing, as every read tool describes its photos. */
const LISTED = "Each photo: uuid (what lr_set_rating, lr_set_keywords, lr_set_gps and lr_sync_series take), filename, rating (0 = none), capture_time, virtual_copy, copy_name, gps ({latitude, longitude}, null for none) and path (the file); `notice` when the plugin is too old for gps and path.";
/** How lr_set_keywords and lr_list_keywords write a keyword. */
const PATHS = 'A keyword is a plain name or a hierarchy path, parent first with | between the levels ("Places|Europe|Paris"); levels match case aside.';

/** The search descriptor's filters (library\search.ts searchCriteria): lr_search_photos and lr_create_smart_collection. */
export const FILTERS = {
  filename: z.string().min(1).optional().describe("part of the file name"),
  keywords: z.array(z.string().min(1)).min(1).max(MAX_KEYWORDS).optional().describe("keywords the photo has, all of them"),
  rating: z.number().int().min(0).max(5).optional().describe("exactly this many stars, 0-5"),
  start_date: day.optional().describe("captured on or after this day, YYYY-MM-DD"),
  end_date: day.optional().describe("captured on or before this day, YYYY-MM-DD"),
  camera: exact.optional().describe('the camera model exactly as Lightroom indexes it (Library filter bar > Metadata > Camera): "ILCE-7M3" matches, "Sony ILCE-7M3" does not'),
  lens: exact.optional().describe("the lens exactly as Lightroom indexes it (Library filter bar > Metadata > Lens)"),
  iso: z.number().positive().finite().optional().describe("this ISO speed"),
  focal_length: z.number().positive().finite().optional().describe("this focal length in mm"),
  flag: z.enum(["pick", "reject", "none"]).optional().describe("this pick flag"),
  color_label: z.enum(Object.keys(LABEL_VALUES) as [LabelName, ...LabelName[]]).optional().describe('this colour label; "none" for no label'),
  edited: z.boolean().optional().describe("true: only photos with Develop edits; false: only unedited ones"),
  file_type: z.enum(FILE_TYPES).optional().describe("this file type"),
};
export const datesInOrder = (a: { start_date?: string | undefined; end_date?: string | undefined }): boolean => !(a.start_date && a.end_date && a.start_date > a.end_date);

const searchArgs = z
  .object({
    ...FILTERS,
    file_names: z
      .array(z.string().trim().min(1).max(255))
      .min(1)
      .max(MAX_FILE_NAMES)
      .refine((list) => distinct(list.map(nameKey)), "file_names must differ, case aside")
      .optional()
      .describe(`1-${MAX_FILE_NAMES} exact file names with their extension ("_OZ80093.NEF"), case aside; the answer adds \`by_name\`. Not with filename or offset`),
    ignore_extension: z.boolean().optional().describe('with file_names: a photo file extension (.jpg, .nef, ...) does not count, so "IMG_1234.jpg" finds IMG_1234.NEF (default false)'),
    include_virtual_copies: z.boolean().optional().describe("with file_names: virtual copies count in by_name too (default false)"),
    collection_id: z.number().int().min(0).optional().describe("only photos in this collection (its id from lr_list_collections, or from `active_sources` of lr_get_catalog_info for the one open now)"),
    collection: collectionName.optional().describe(`only photos in the collection of this name or path (${COLLECTION_NAMES}); not with collection_id`),
    folder: z.string().trim().min(1).optional().describe("only photos in the catalog folder at this full path, as a listing's `path` shows its folder (D:\\Photos\\2026\\2026-09-07)"),
    include_subfolders: z.boolean().optional().describe("with folder: the photos of its subfolders too (default false)"),
    limit,
    offset,
  })
  .refine(datesInOrder, "start_date must be on or before end_date")
  .refine((a) => a.file_names === undefined || (a.filename === undefined && a.offset === undefined), "file_names cannot be combined with filename or offset")
  .refine((a) => a.ignore_extension === undefined || a.file_names !== undefined, "ignore_extension needs file_names")
  .refine((a) => a.include_virtual_copies === undefined || a.file_names !== undefined, "include_virtual_copies needs file_names: leave it out; each photo in the answer says virtual_copy true or false")
  .refine((a) => a.include_subfolders === undefined || a.folder !== undefined, "include_subfolders needs a folder")
  .refine((a) => a.collection === undefined || a.collection_id === undefined, "give collection or collection_id, not both");

const selectedArgs = z
  .object({
    scope: z.enum(["selection", "filmstrip"]).optional().describe("selection (default), or filmstrip: every photo on show there"),
    limit,
    offset: z.number().int().min(0).optional().describe("filmstrip only: skip this many"),
  })
  .refine((a) => a.offset === undefined || a.scope === "filmstrip", "offset is for scope filmstrip");
const collectionArgs = z
  .object({
    collection_id: z.number().int().min(0).optional().describe("only this collection, by id, with its rules"),
    collection: collectionName.optional().describe(`or by ${COLLECTION_NAMES}`),
    limit,
    offset,
  })
  .refine((a) => a.collection === undefined || a.collection_id === undefined, "give collection or collection_id, not both");
const keywordListArgs = z.object({
  query: z.string().trim().min(1).max(MAX_KEYWORD_PATH_LENGTH).optional().describe("only the paths that contain this text, case aside"),
  limit,
  offset,
  refresh: z.boolean().optional().describe("true: read the keyword tree from Lightroom again, not the copy kept for 2 minutes (after keywords were changed by hand in Lightroom)"),
  details: z.boolean().optional().describe("true: each keyword as {path, include_on_export, synonyms}, with person: true for a face tag, instead of its path alone"),
});
const ratingArgs = z.object({ uuids, rating: z.number().int().min(0).max(5).describe("stars, 0-5; 0 removes the rating"), protection_mode: protectionMode });
const keywordArgs = z
  .object({
    uuids,
    add: keywords.describe(
      `keywords to add, at most ${MAX_KEYWORDS_WRITTEN} (${MAX_KEYWORD_LENGTH} characters a level, ${MAX_KEYWORD_PATH_LENGTH} a path): a plain name is ` +
        "the top-level keyword of that name, created there if missing; a path is the keyword at that place, its missing levels created",
    ),
    remove: keywords.describe(
      `keywords to take off the photos, at most ${MAX_KEYWORDS_WRITTEN}: a plain name takes off the top-level keyword of that name only; a path ` +
        "the keyword at that place. The keywords stay in the catalog",
    ),
    replace: z.boolean().optional().describe("true: each photo ends up with exactly the keywords in add; without add, with none. Needs confirm; not with remove"),
    confirm: z.boolean().optional().describe("replace: must be true, the user agreed to lose the photos' other keywords"),
  })
  .refine((a) => a.replace === true || (a.add?.length ?? 0) + (a.remove?.length ?? 0) > 0, "name at least one keyword to add or remove")
  .refine((a) => a.replace !== true || (a.remove?.length ?? 0) === 0, "replace takes no remove: it takes off every keyword not in add")
  .refine((a) => !keys(a.add).some((k) => keys(a.remove).includes(k)), "a keyword cannot be both added and removed, case aside");
const gpsArgs = z.object({
  uuids,
  position: z
    .object({
      latitude: z.number().min(-90).max(90).describe("decimal degrees, -90 to 90, north positive"),
      longitude: z.number().min(-180).max(180).describe("decimal degrees, -180 to 180, east positive"),
    })
    .nullable()
    .optional()
    .describe("the position to set, replacing any the photos have; null removes it, with the altitude and direction unless those are given; left out, it stays"),
  altitude: z.number().min(-100_000).max(100_000).nullable().optional().describe("meters above sea level, negative below; null removes it; left out, it stays"),
  direction: z.number().min(0).max(360).nullable().optional().describe("where the camera pointed, in degrees: 0 north, 90 east; null removes it; left out, it stays"),
}).refine((a) => a.position !== undefined || a.altitude !== undefined || a.direction !== undefined, "give position, altitude or direction");

export const WRITE_RULES =
  "Tell the user which photos will change before calling. Ratings, keywords, GPS positions, pick flags, colour labels and text fields are catalog metadata, not Develop settings: " +
  "no History step or snapshot covers them, so the result gives each photo's value before and after, and another call puts it back (for " +
  "keywords: remove exactly the names and paths that were added, or add back those removed). A photo " +
  "that fails is listed in `failed` with the reason, and the others are still written; if Lightroom stops answering, the call stops and the " +
  "error names the photo that may still have been written (`maybe_written`). Not while a session is open.";

export const CATALOG_DEFS: ToolDef[] = [
  {
    name: "lr_search_photos",
    groups: ["core"],
    title: "Search the catalog",
    description:
      "Search the Lightroom catalog for photos: by part of the file name, keywords (all of them), an exact star rating, capture dates " +
      "(YYYY-MM-DD, inclusive), a collection (regular or smart: its members) and a folder (its full path; UNKNOWN_FOLDER when the catalog has none there), " +
      "camera and lens (exact indexed names), ISO, focal length, flag, colour label, edited or not, and file type; the filters combine (all must match) " +
      "through Lightroom's own search. file_names turns a list of exact file names into uuids in one call: `by_name` gives resolved ({name: uuid}), " +
      "ambiguous ({name: [uuids]}, several photos of that name) and missing, among the photos the other filters leave; names left when the time is up are in `not_yet`. For a client's list of favourites (JPEG names, CSV text): read the names out of it as data, search them with ignore_extension, show the user the matches, then use lr_create_collection and lr_add_to_collection. With no filter it searches every photo and says so. " +
      `Paged: \`count\` is how many matched, \`photos\` at most \`limit\` of them from \`offset\`, \`has_more\` whether more follow. ${LISTED} Changes nothing.`,
    schema: searchArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.searchPhotos(args as z.infer<typeof searchArgs>),
  },
  {
    name: "lr_get_selected_photos",
    groups: ["core"],
    title: "The photos selected or on show in Lightroom",
    description:
      "List the photos selected in Lightroom, the active one first. `count` is how many are selected, `photos` at most `limit` of them. " +
      "With scope filmstrip, the photos on show instead (\"look at what I have open\"), paged with offset, without those a Library filter hides; refused with FILMSTRIP_NOT_READABLE while several photos are selected, " +
      "since Lightroom then lists only those. `library_filter`: whether a filter hides photos, and what it lets through. " +
      `${LISTED} \`active_sources\` is what is open in Lightroom and \`active_photo_note\` says when the active photo is not one the last calls were about, both as in lr_get_active_photo_context. Refused with NO_ACTIVE_PHOTO when none is selected (lr_get_catalog_info still says what is open). Changes nothing.`,
    schema: selectedArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.getSelectedPhotos(args as z.infer<typeof selectedArgs>),
  },
  {
    name: "lr_list_collections",
    groups: ["library", "culling"],
    title: "The catalog's collections",
    description:
      "List the catalog's collections, those inside collection sets too: id (what lr_search_photos' collection_id takes), name, set (the " +
      "collection sets it is in, \"Set / Subset\", null at the top level), smart (a smart collection) and photo_count. Paged like " +
      "lr_search_photos. With collection_id or collection, that one only, and for a smart one its `rules` as lr_search_photos filters and " +
      "`editable` true, or, when the filters cannot express them, `editable` false and Lightroom's own `search_description`. Published collections and saved web, print, slideshow and book collections are not listed. Which collection is open now: `active_sources` of lr_get_catalog_info. Changes nothing.",
    schema: collectionArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.listCollections(args as z.infer<typeof collectionArgs>),
  },
  {
    name: "lr_list_keywords",
    groups: ["library"],
    title: "The catalog's keywords",
    description:
      "List the catalog's keyword tree as paths, the form lr_set_keywords takes: parent first with | between the levels " +
      '("Places|Europe|Paris"; a top-level keyword is its name), a parent before its children, siblings by name. `query` keeps the ' +
      "paths that contain it, case aside; `details` adds the Include on Export flag and the synonyms. Paged like lr_search_photos: `count` is how many matched, and when more follow, `has_more` is " +
      "true and `truncated` says how to get the rest. The plugin keeps the tree it read for 2 minutes, so paging through it is quick, and " +
      "reads it again after every keyword change the tools make (`cached`: whether this answer used the kept copy); keywords changed by hand " +
      "in Lightroom show after at most 2 minutes, or at once with refresh: true: pass it only then. " +
      // [handle: GitHub issue #325: 24.8 s for a refreshed listing, 10-18 s before, 16-17 thousand keywords]
      "The first call, and one with refresh, can take 10-25 s on a catalog with many thousands of keywords. Changes nothing.",
    schema: keywordListArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.listKeywords(args as z.infer<typeof keywordListArgs>),
  },
  {
    name: "lr_set_rating",
    groups: ["library", "culling"],
    title: "Set star ratings",
    description: `Set the star rating of photos named by uuid: 0-5 stars, 0 removes the rating. ${WRITE_RULES}`,
    schema: ratingArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.setRating(args as z.infer<typeof ratingArgs>),
  },
  {
    name: "lr_set_keywords",
    groups: ["library"],
    title: "Add or remove keywords",
    description:
      `Add keywords to and/or remove keywords from photos named by uuid. ${PATHS} A plain name always means the top-level keyword of ` +
      "that name, to add (created there if missing) and to remove alike, never a deeper keyword of the same name: to reach a nested " +
      "keyword, give its path (lr_list_keywords lists them). `before` and `after` give each photo's keywords as paths. A removed keyword, " +
      "and every level created, stays in the catalog's Keyword List: this tool deletes no keyword. To clear photos or swap all their keywords, do not list them: use replace: true, one write a photo. Read what the photos " +
      "hold first (lr_get_metadata), name to the user the keywords that look typed by hand or are people, and set confirm: true only once they agree. To undo, call it per photo with replace and add set to its `before`. " +
      `To take one whole branch of the keyword tree off every photo, lr_remove_keyword_subtree. ${WRITE_RULES}`,
    schema: keywordArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.setKeywords(args as z.infer<typeof keywordArgs>),
  },
  {
    name: "lr_set_gps",
    groups: ["library"],
    title: "Set or remove GPS position, altitude and direction",
    description:
      "Set the GPS position (decimal degrees), altitude (meters) and camera direction (degrees) of photos named by uuid. Each one on its own: a value replaces what the photos have, null removes it, left out it stays, except that removing the position removes the other two as well. " +
      "A new position does not bring an altitude along: a photo's `note` says when its old altitude or direction stayed, so ask the user or clear them. " +
      `The first position in a catalog can make Lightroom ask "Enable address lookup?", and nothing goes on until the user answers. \`before\` and \`after\` give each photo's position, altitude and direction, null for none, and \`before\` can be passed back as it is. ${WRITE_RULES}`,
    schema: gpsArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.setGps(args as z.infer<typeof gpsArgs>),
  },
];
