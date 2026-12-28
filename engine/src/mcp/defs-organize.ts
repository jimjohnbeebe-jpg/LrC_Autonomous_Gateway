// The MCP definitions of issue #218's catalog organisation tools (plugin 1.5.0): lr_create_smart_collection and
// lr_delete_collection (tools-collections.ts), lr_edit_collection (issue #309, tools-collection-edit.ts), lr_list_folders (tools-catalog.ts), lr_rename_keyword and
// lr_remove_keyword_subtree (tools-keywords.ts), lr_edit_keyword (issue #376, tools-keyword-edit.ts), lr_export_metadata (tools-export-metadata.ts).

import { z } from "zod";
import { MAX_KEYWORD_LENGTH, MAX_KEYWORD_PATH_LENGTH, MAX_PAGE, MAX_PHOTOS, keywordKey, keywordLevels } from "../library/index.js";
import { COLLECTION_NAMES, FILTERS, WRITE_RULES, collectionName, datesInOrder, keyword, limit, offset, uuids } from "./defs-catalog.js";
import { META_WRITE, createArgs } from "./defs-files.js";
import { SOURCE, oneCollection } from "./defs-scenes.js";
import type { ToolDef } from "./defs-shared.js";
import { editCollection } from "./tools-collection-edit.js";
import { createSmartCollection, deleteCollection } from "./tools-collections.js";
import { listFolders } from "./tools-catalog.js";
import { MAX_EXPORTED, exportMetadata, namesPhotos } from "./tools-export-metadata.js";
import { editKeyword } from "./tools-keyword-edit.js";
import { removeKeywordSubtree, renameKeyword, setKeywordSynonyms } from "./tools-keywords.js";

const smartArgs = createArgs.extend(FILTERS).refine(datesInOrder, "start_date must be on or before end_date");
const editArgs = z
  .object({
    collection_id: z.number().int().min(0).optional().describe("the collection's id from lr_list_collections"),
    collection: collectionName.optional().describe(`or the collection by ${COLLECTION_NAMES}`),
    new_name: z.string().trim().min(1).max(255).refine((s) => !s.includes("/"), 'new_name is one name, without "/"; move_to moves the collection').optional().describe("its new name (one level)"),
    move_to: z.string().trim().max(1000).optional().describe('the existing collection set to move it into, by its path ("Set / Subset"); "/" moves it to the top level; leave out to leave it where it is'),
    rules: z.strictObject(FILTERS).refine(datesInOrder, "start_date must be on or before end_date").optional().describe("smart collections only: the filters that replace all its rules (all must match; at least one)"),
  })
  .refine((a) => (a.collection_id === undefined) !== (a.collection === undefined), "give collection_id or collection, one of them")
  .refine((a) => a.new_name !== undefined || Boolean(a.move_to) || a.rules !== undefined, "give new_name, move_to or rules");
const deleteArgs = z
  .object({
    collection_id: z.number().int().min(0).optional().describe("the collection's id from lr_list_collections"),
    collection: collectionName.optional().describe(`or the collection by ${COLLECTION_NAMES}`),
    collection_set: collectionName.optional().describe('or a collection set, by its path as lr_list_collections shows sets ("Set / Subset")'),
    delete_contents: z.boolean().optional().describe("with collection_set: true also deletes everything inside it, saved web, slideshow, print and book collections included; always needed for a set"),
    confirm: z.boolean().describe("must be true: the user agreed to delete this collection or set"),
  })
  .refine((a) => [a.collection_id, a.collection, a.collection_set].filter((v) => v !== undefined).length === 1, "give collection_id, collection or collection_set, one of them");
const pageArgs = z.object({ limit, offset });
const renameArgs = z.object({
  path: keyword.describe('the keyword: a plain name is the top-level keyword, a path ("Places|Europe|Paris") the keyword at that place'),
  new_name: z.string().trim().min(1).max(MAX_KEYWORD_LENGTH).refine((s) => !s.includes("|"), "new_name is one keyword name, not a path").describe("its new name (one level)"),
});
const editKeywordArgs = z
  .object({
    path: keyword.describe("the keyword: a plain name (top level) or a path"),
    move_to: z
      .string()
      .trim()
      .max(MAX_KEYWORD_PATH_LENGTH)
      .refine((k) => k === "" || keywordLevels(k) !== null, 'a keyword path cannot have an empty level ("A||B", "|A", "A|")')
      .optional()
      .describe('the keyword to move it under, by path; "/" moves it to the top level; leave out to leave it where it is'),
    create_parents: z.boolean().optional().describe("true: make the levels of move_to that do not exist; they cannot be deleted again by a tool"),
    include_on_export: z.boolean().optional().describe("false keeps the keyword out of exported files (a private keyword), true writes it into them"),
  })
  .refine((a) => Boolean(a.move_to) || a.include_on_export !== undefined, "give move_to or include_on_export");
const subtreeArgs = z
  .object({
    path: keyword.describe("the keyword whose subtree comes off: it and every keyword under it (a plain name is the top-level keyword)"),
    uuids: uuids.optional().describe(`the photos to take them off, 1-${MAX_PHOTOS}; left out (and no catalog_wide), the photos selected in Lightroom`),
    catalog_wide: z.boolean().optional().describe("true: every photo in the catalog that holds one of them; needs confirm: true"),
    confirm: z.boolean().optional().describe("true when the user agreed to a catalog_wide removal"),
  })
  .refine((a) => !(a.catalog_wide === true && a.uuids !== undefined), "give uuids or catalog_wide, not both");
const synonymList = (max: number) => z.array(z.string().trim().min(1).max(max)).max(500);
const names = synonymList(MAX_KEYWORD_LENGTH)
  .refine((l) => new Set(l.map(keywordKey)).size === l.length, "synonyms must differ, case aside")
  .optional();
const synonymArgs = z
  .object({
    path: keyword.describe("the keyword: a plain name (top level) or a path"),
    // Looser than add and remove: the undo sends back the list as Lightroom held it, long or repeated names included.
    synonyms: synonymList(MAX_KEYWORD_PATH_LENGTH).optional().describe("the whole new list; [] clears it"),
    add: names.describe("synonyms to add to the list"),
    remove: names.describe("synonyms to take off it"),
  })
  .refine((a) => (a.synonyms !== undefined) !== (a.add !== undefined || a.remove !== undefined), "give synonyms, or add and/or remove")
  .refine((a) => !(a.add ?? []).some((s) => (a.remove ?? []).map(keywordKey).includes(keywordKey(s))), "a synonym cannot be both added and removed");
const exportArgs = z
  .object({
    uuids: z.array(z.string().min(1)).min(1).max(MAX_PAGE).optional().describe(`the photos, 1-${MAX_PAGE}; left out, those named below, else the photos selected in Lightroom`),
    collection_id: SOURCE.collection_id,
    collection: SOURCE.collection,
    from_folder: SOURCE.folder,
    include_subfolders: z.boolean().optional().describe("with from_folder: the photos of its subfolders too (default false)"),
    start_date: SOURCE.start_date,
    end_date: SOURCE.end_date,
    export_id: z.string().min(1).optional().describe("the `export_id` of an answer with `not_yet`, alone: goes on with that file"),
    folder: z.string().trim().min(1).optional().describe("an absolute folder for the file; left out, %TEMP%\\LrC-AVG\\metadata"),
    develop: z
      .union([z.boolean(), z.array(z.string().min(1)).min(1).max(200)])
      .optional()
      .describe('also the Develop settings: true for all, or the canonical names wanted (["exposure", "hsl.orange.sat"], as in lr_get_active_photo_context `settings`)'),
  })
  .refine(datesInOrder, "start_date must be on or before end_date")
  .refine(oneCollection, "give collection or collection_id, not both")
  .refine((a) => a.include_subfolders === undefined || a.from_folder !== undefined, "include_subfolders needs from_folder")
  .refine((a) => a.uuids === undefined || !namesPhotos(a), "give uuids, or a collection, folder or days, not both")
  .refine((a) => a.export_id === undefined || Object.values(a).filter((v) => v !== undefined).length === 1, "export_id goes alone: it already names the photos, the file and the settings");

export const ORGANIZE_DEFS: ToolDef[] = [
  {
    name: "lr_create_smart_collection",
    groups: ["library"],
    title: "Create a smart collection",
    description:
      "Create a smart collection whose rules are lr_search_photos' filters (all must match; at least one; no folder or collection rule), at " +
      "the top level or inside collection sets, which are created when missing. A collection of that name already there is refused " +
      `(ALREADY_EXISTS): nothing is replaced. Returns its id, photo_count and the rules; Lightroom keeps it filled. ${META_WRITE}`,
    schema: smartArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(createSmartCollection, args as z.infer<typeof smartArgs>),
  },
  {
    name: "lr_edit_collection",
    groups: ["library"],
    title: "Rename, move or re-rule a collection",
    description:
      "Rename a collection (new_name), move it into an existing collection set or to the top level (move_to), and/or replace a smart collection's " +
      "rules (rules: lr_search_photos' filters); its id stays. Refused: a name already there, case aside (ALREADY_EXISTS), an unknown set, and " +
      "rules in place of ones the filters cannot express (RULES_NOT_EDITABLE). `before` and `after` are what Lightroom read back; `undo` " +
      `says how to put it back. ${META_WRITE}`,
    schema: editArgs,
    // Destructive: `rules` replaces what was there.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(editCollection, args as z.infer<typeof editArgs>),
  },
  {
    name: "lr_delete_collection",
    groups: ["library"],
    title: "Delete a collection or collection set",
    description:
      "Delete a collection or smart collection, named by id or by name, or a collection set by its path; the photos stay in the catalog. Needs " +
      "confirm: true: ask the user first. A set also needs delete_contents: true: without it SET_NOT_EMPTY counts what is in it, so " +
      "tell the user those counts, and that saved web, slideshow, print and book collections in it are not counted but deleted for good. `before` gives what makes each collection again (member_uuids, or a smart one's rules) and `undo` how; " +
      "a set whose collections hold more than 5,000 photos in all is refused. Published collections are never touched. " +
      META_WRITE,
    schema: deleteArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(deleteCollection, args as z.infer<typeof deleteArgs>),
  },
  {
    name: "lr_list_folders",
    groups: ["library"],
    title: "The catalog's folders",
    description:
      "List the catalog's folders as a tree in order, a parent before its children: path (the full path lr_search_photos' folder takes), name, " +
      "depth (0 for a root) and photo_count (the folder's own photos, not its subfolders'). Paged like lr_search_photos. For a folder's photos " +
      "call lr_search_photos with folder (and include_subfolders). Changes nothing.",
    schema: pageArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(listFolders, args as z.infer<typeof pageArgs>),
  },
  {
    name: "lr_rename_keyword",
    groups: ["library"],
    title: "Rename a keyword",
    description:
      "Rename one keyword in place: every photo that holds it shows the new name; its parent, children and synonyms stay. A sibling of the new " +
      "name (case aside) is refused: a rename never merges keywords. A change of case only works too. `before` and `after` are its paths; " +
      `\`undo\` says how to put it back. ${META_WRITE}`,
    schema: renameArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(renameKeyword, args as z.infer<typeof renameArgs>),
  },
  {
    name: "lr_edit_keyword",
    groups: ["library"],
    title: "Move a keyword, or keep it out of exports",
    description:
      "Move one keyword under another or to the top level (move_to), with its children, synonyms and photos, and/or set its Include on Export flag " +
      "(include_on_export; its children keep their own). Refused: a move under itself or a keyword below it, and a name already there, case aside: a " +
      "move never merges keywords. To sort several keywords under a new one, call it for each, the first with create_parents: true. lr_list_keywords " +
      `with details reads the flags. \`before\` and \`after\` give path, flag, children and photo_count; \`undo\` says how to put it back. ${META_WRITE}`,
    schema: editKeywordArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(editKeyword, args as z.infer<typeof editKeywordArgs>),
  },
  {
    name: "lr_set_keyword_synonyms",
    groups: ["library"],
    title: "Set a keyword's synonyms",
    description:
      "Replace one keyword's synonyms (`synonyms`), or `add` and/or `remove` some, case aside; its name, place and photos stay. `before` and " +
      `\`after\` are the lists; \`undo\` says how to put them back. ${META_WRITE}`,
    schema: synonymArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(setKeywordSynonyms, args as z.infer<typeof synonymArgs>),
  },
  {
    name: "lr_remove_keyword_subtree",
    groups: ["library"],
    title: "Take a keyword and its children off photos",
    description:
      "Take a keyword and every keyword under it off photos: those named by uuid, else those selected in Lightroom, or with catalog_wide and " +
      `confirm: true every photo that holds one. The keywords stay in the Keyword List. At most ${MAX_PHOTOS} photos a call; \`not_yet\` or ` +
      `\`remaining\` with \`next\` say how to go on. \`before\` and \`after\` give each photo's keywords. ${WRITE_RULES}`,
    schema: subtreeArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(removeKeywordSubtree, args as z.infer<typeof subtreeArgs>),
  },
  {
    name: "lr_export_metadata",
    groups: ["library", "files"],
    title: "Export photos' metadata to a JSON file",
    description:
      `Write the catalog metadata of up to ${MAX_EXPORTED} photos (named by uuid, a collection, a folder or days, else the selection) to a new JSON file: per photo what ` +
      "lr_get_metadata reads, keyword paths included. With `develop`, each photo also has `develop`: process_version, pipeline and `settings` by canonical name " +
      "(true adds `sdk`, every setting under Lightroom's own key; with chosen names, one the photo does not have is left out). The file is new each time (lrc-avg-metadata-<time>.json); no file is ever overwritten. " +
      "Returns its path. A call works for about 30 seconds: while `not_yet` counts photos left, call again with only `export_id`, which adds them to the same file, and tell the user how far it is. `failed` lists photos Lightroom could not read. Changes nothing in the catalog.",
    schema: exportArgs,
    // Not read-only: each call writes a new file (a retry after `pending` must not be treated as disposable).
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(exportMetadata, args as z.infer<typeof exportArgs>),
  },
];
