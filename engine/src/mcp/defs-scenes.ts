// The MCP definition of lr_segment_scenes (GitHub issue #401, tools-scenes.ts).

import { z } from "zod";
import { COLLECTION_NAMES, collectionName, datesInOrder, day } from "./defs-catalog.js";
import type { ToolDef } from "./defs-shared.js";
import { namesSource } from "./photo-source.js";
import { DEFAULT_GAP_MINUTES, LONG_PAUSE_MINUTES } from "./scenes.js";
import { DEFAULT_SHOWN, MAX_SCENE_PHOTOS, MAX_SHOWN, ROWS, segmentScenes } from "./tools-scenes.js";

/** Which photos, for the tools that read a long list (photo-source.ts); none of them: the selection. */
export const SOURCE = {
  collection_id: z.number().int().min(0).optional().describe("the photos of this collection (id from lr_list_collections)"),
  collection: collectionName.optional().describe(`or of the collection by ${COLLECTION_NAMES}`),
  folder: z.string().trim().min(1).optional().describe("the photos in the catalog folder at this full path (D:\\Photos\\2026\\2026-09-07)"),
  include_subfolders: z.boolean().optional().describe("with folder: those of its subfolders too (default false)"),
  start_date: day.optional().describe("captured on or after this day, YYYY-MM-DD"),
  end_date: day.optional().describe("captured on or before this day, YYYY-MM-DD"),
};
export const oneCollection = (a: { collection?: unknown; collection_id?: unknown }): boolean => a.collection === undefined || a.collection_id === undefined;
export const subfoldersNeedFolder = (a: { folder?: unknown; include_subfolders?: unknown }): boolean => a.include_subfolders === undefined || a.folder !== undefined;

const scenesArgs = z
  .object({
    ...SOURCE,
    scene_id: z.string().min(1).optional().describe("the `scene_id` of an earlier answer: goes on reading, or shows or cuts the same photos again without reading them"),
    gap_minutes: z.number().min(0.1).max(LONG_PAUSE_MINUTES).optional().describe(`a pause longer than this starts a scene when the light after it is another (default ${DEFAULT_GAP_MINUTES}); an hour always does`),
    sensitivity: z.enum(["few", "normal", "many"]).optional().describe("how small a change of light starts a scene: few scenes, or many (default normal)"),
    one_scene: z.boolean().optional().describe("do not cut: the user picked these photos as one scene, such as a sunset (default false)"),
    page: z.number().int().min(1).optional().describe(`the sheet and list of ${ROWS} scenes at a time (default 1)`),
    show: z.number().int().min(1).optional().describe("list the photos of this scene instead, by its number"),
    limit: z.number().int().min(1).max(MAX_SHOWN).optional().describe(`with show: how many photos, 1-${MAX_SHOWN} (default ${DEFAULT_SHOWN})`),
    offset: z.number().int().min(0).optional().describe("with show: how many to skip (default 0)"),
  })
  .refine(datesInOrder, "start_date must be on or before end_date")
  .refine(oneCollection, "give collection or collection_id, not both")
  .refine(subfoldersNeedFolder, "include_subfolders needs a folder")
  .refine((a) => a.scene_id === undefined || !namesSource(a), "scene_id already names the photos: leave out the collection, folder and dates")
  .refine((a) => a.one_scene !== true || (a.gap_minutes === undefined && a.sensitivity === undefined), "one_scene cuts nothing: leave out gap_minutes and sensitivity")
  .refine((a) => a.show !== undefined || (a.limit === undefined && a.offset === undefined), "limit and offset need show")
  .refine((a) => a.show === undefined || a.page === undefined, "give show or page, not both");

export const SCENE_DEFS: ToolDef[] = [
  {
    name: "lr_segment_scenes",
    groups: ["culling", "develop"],
    title: "Split a shoot into scenes by its light",
    description:
      `Cut a whole shoot (up to ${MAX_SCENE_PHOTOS} photos: a collection, a folder, days, or the selection) into scenes of one light, without you looking at each photo. The cut follows pauses, then the exposure settings, then the ` +
      "colour of greys in Lightroom's cached previews; a single odd frame or a slow sunset splits nothing. The image is one sheet with a row per scene, KEY on the photo to edit first. `list`, per scene: `photos`, `from`, `to`, `starts_because` " +
      "(pause, light, color), `key_photo` with `because` (flagged or starred: the user's own choice; typical: closest to the scene, among its sharper half), `other_key_photos` when the scene holds clearly different kinds of picture (KEY 1, 2, 3 on the sheet; `stands_for`: how many photos are like it): look at them and let the user pick the one whose look the scene should get, `drift` when the light goes one way through it (`ev`, below 0 = darker; its `first` and `last` photo are the two to edit), and " +
      "`unlike_the_rest`, how many photos stand out from their scene. `show` lists one scene's photos, with `looks` (darker, warmer, ...) on those that stand out. Show the user the sheet and ask whether the cuts are right: `sensitivity` or " +
      "`gap_minutes` with `scene_id` cut again at once and number the scenes anew; `one_scene` leaves photos the user picked together uncut. A long shoot takes several calls of about 30 seconds: while `complete` is false, call again with `scene_id` and tell the user how far it is. " +
      "The numbers are measurements: whether a photo is good is for the user to say. The photos are kept 4 hours after the last use; new edits and photos are seen only by a new run. Not while a session is open. Changes nothing.",
    schema: scenesArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof scenesArgs>) => segmentScenes(ctx, a), args as z.infer<typeof scenesArgs>),
  },
];
