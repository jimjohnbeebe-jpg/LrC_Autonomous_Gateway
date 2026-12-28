// The MCP definitions of GitHub issue #309's photo tools (tools-photos.ts): lr_rotate_photos, lr_smart_previews and
// lr_get_catalog_info; and lr_show_photos (issue #358, tools-show.ts). Upstream's names: rotate_photos, build_smart_previews, remove_smart_previews, get_catalog_info
// [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/tool-contracts.ts:967-1017, 1332-1340].

import { z } from "zod";
import { MAX_COLLECTION_PHOTOS } from "../library/index.js";
import { collectionName, uuids } from "./defs-catalog.js";
import { TIMED, noArgs, type ToolDef } from "./defs-shared.js";
import { SHOW_SOURCES, SHOW_VIEWS, SHOW_ZOOMS, showPhotos } from "./tools-show.js";
import { getCatalogInfo, rotatePhotos, smartPreviews } from "./tools-photos.js";

const rotateArgs = z.object({ uuids, direction: z.enum(["left", "right"]).describe("a quarter turn left (counterclockwise) or right (clockwise), from how the photo stands now") });
const smartPreviewArgs = z.object({
  uuids,
  action: z.enum(["status", "build", "remove"]).describe("status reads only; build makes the missing ones; remove deletes them"),
  confirm: z.boolean().optional().describe("remove: must be true, the user agreed to it"),
});

const showArgs = z
  .object({
    uuids: z.array(z.string().min(1)).min(1).max(MAX_COLLECTION_PHOTOS).optional().describe(`the photos to select, 1-${MAX_COLLECTION_PHOTOS}, the first one active`),
    select_none: z.boolean().optional().describe("true leaves nothing selected; not with uuids"),
    collection_id: z.number().int().min(0).optional().describe("open this collection, by id"),
    collection: collectionName.optional().describe('or by name, or by path ("Set / Name")'),
    folder: z.string().min(1).optional().describe("or open this folder, by its full path as lr_list_folders gives it"),
    source: z.enum(SHOW_SOURCES).optional().describe("or open one of the Catalog panel's own"),
    view: z.enum(SHOW_VIEWS).optional().describe("grid, loupe, compare or survey in the Library; develop, or before_after side by side in Develop"),
    zoom: z.enum(SHOW_ZOOMS).optional().describe('"100" is 1:1; fit and fill need a newer Lightroom'),
    panel: z.string().min(1).optional().describe('opens Develop on the panel that holds this slider, by a name lr_step takes ("exposure", "hsl.orange.sat")'),
  })
  .refine((a) => [a.collection_id, a.collection, a.folder, a.source].filter((v) => v !== undefined).length <= 1, "give one of collection_id, collection, folder and source")
  .refine((a) => a.select_none !== true || a.uuids === undefined, "give uuids or select_none, not both")
  .refine((a) => Object.values(a).some((v) => v !== undefined && v !== false), "say what to show")
  .refine((a) => a.panel === undefined || a.view === undefined || a.view === "develop" || a.view === "before_after", "panel is in Develop: leave view out, or develop or before_after");

export const PHOTO_DEFS: ToolDef[] = [
  {
    name: "lr_show_photos",
    groups: ["library", "culling", "develop"],
    title: "Show photos on the user's screen",
    description:
      "Show the user something in Lightroom: open a collection, a folder, All Photographs, the Quick Collection or the previous import; select photos by uuid; switch the view; zoom; " +
      "open the Develop panel of a slider (\"show me what you did\": the photo, view before_after, or panel with a slider you changed). It moves what is on their screen, so call it only when the user " +
      "asks to see something, never to help another tool. Without a source the photos are selected where the user is, else in All Photographs. `hidden` names photos that could not be " +
      "shown and why: tell the user. When none can be shown, their view is put back. `before` says what was open, and `undo` how to go back. No photo changes. Not while a session is open.",
    schema: showArgs,
    // Not a read: a client that asks before a change should ask before it moves the user's screen.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(showPhotos, args as z.infer<typeof showArgs>),
  },
  {
    name: "lr_rotate_photos",
    groups: ["library"],
    title: "Turn photos a quarter",
    description:
      "Turn photos named by uuid a quarter to the left or right. The turn is relative: each call turns them once more, so never repeat a call to make sure; " +
      "after an error or no answer look at the photo first (lr_get_preview). After about 30 seconds it starts no more photos: those in `not_yet` were not " +
      "turned, so call again with only them. Only a `pending` answer (still busy at 50 seconds) is collected by repeating the identical call: do that before " +
      "any other turn. `before` and `after` are Lightroom's orientation codes (AB as shot, then BC, CD, DA " +
      "to the right; BA, AD, DC, CB when flipped). Undo: one call in the opposite direction. A video or a photo whose orientation cannot be read is listed in " +
      "`failed`, not turned. What a turn does to an existing crop or masks is [unverified]: look at such a photo afterwards. Tell the user which photos will " +
      "turn before calling. Not while a session is open.",
    schema: rotateArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(rotatePhotos, args as z.infer<typeof rotateArgs>),
  },
  {
    name: "lr_smart_previews",
    groups: ["library"],
    title: "Smart Previews: status, build, remove",
    description:
      "Smart Previews are small copies Lightroom can edit while the original file is offline. For photos named by uuid, each returned with its `path` and `copy_name`: status gives smart_preview " +
      "(present, absent, unknown, unsupported_video) and original (online, offline, unknown); build makes the missing ones; remove deletes them (the " +
      "originals stay) and needs confirm: true: ask the user first. build and remove give `before` and `after` as read back, and list in `failed` a photo whose " +
      `original is not on disk: the Smart Preview would be its only editable copy. Virtual copies share their original's Smart Preview. ${TIMED} ` +
      "build and remove not while a session is open.",
    schema: smartPreviewArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(smartPreviews, args as z.infer<typeof smartPreviewArgs>),
  },
  {
    name: "lr_get_catalog_info",
    groups: ["core"],
    title: "The open catalog and this Lightroom",
    description:
      "Which catalog is open (path, name), the platform, the Lightroom Classic, plugin and engine versions with any `notices`, `develop_history_recording` (whether this catalog records Develop History; null when this Lightroom cannot say, before 16.1), `approved_catalogs` (whether the user limits which catalogs LrC-AVG may change, and whether this one is approved), and `features`: those that need a " +
      "newer Lightroom Classic, each with the tools it is for, available or not, and the reason when not. `active_sources`: what the user has open in Lightroom now, each with its " +
      "`kind` (collection, smart_collection, collection_set, published_collection, published_collection_set, folder, all_photographs, quick_collection, previous_import, …), name, " +
      "`set` and id (a collection's or smart collection's id is lr_search_photos' collection_id) or a folder's `path`; `selected_count`: how many photos are selected. For \"the current collection\" read this first, " +
      "anew for each request, and tell the user its name. Needs no photo selected and works at any time. " +
      "Changes nothing.",
    schema: noArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools) => tools.call(getCatalogInfo, {}),
  },
];
