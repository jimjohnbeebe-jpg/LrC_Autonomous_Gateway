// The MCP definitions of the collection and file tools (GitHub issue #55; tools-collections.ts,
// tools-files.ts, tools-export.ts): lr_create_collection, lr_add_to_collection, lr_export_photos and lr_import_photos; and
// lr_apply_denoise (tools-denoise.ts, issue #190), which works through photos the same way.

import { z } from "zod";
import { COLOR_SPACES, MAX_CHOSEN, MAX_COLLECTION_PHOTOS, MAX_EXPORT_PHOTOS, isAbsoluteFolder, templateProblem } from "../library/index.js";
import { setLevels } from "./tools-collections.js";
import { AS_USUAL, TIMED, type ToolDef } from "./defs-shared.js";

const distinct = (list: readonly unknown[]): boolean => new Set(list).size === list.length;
const uuids = (max: number) =>
  z
    .array(z.string().min(1))
    .min(1)
    .max(max)
    .refine(distinct, "uuids must differ")
    .describe(`the photos' uuids, 1-${max} (from lr_search_photos, lr_get_selected_photos or lr_import_photos)`);
export const folder = z
  .string()
  .trim()
  .min(1)
  .refine(isAbsoluteFolder, "must be an absolute path, such as C:\\Users\\<name>\\Pictures\\Exports; ~ is the user's home folder");
const pixels = z.number().int().min(1).max(65000);
const FORMATS = ["jpeg", "png", "tiff", "jxl", "avif", "original"] as const;

export const createArgs = z.object({
  name: z.string().trim().min(1).max(255).describe("the collection's name"),
  set: z
    .string()
    .trim()
    .min(1)
    .refine((s) => setLevels(s).every((level) => level.length > 0), 'a set path cannot have an empty level ("2026 / / Trips")')
    .optional()
    .describe('the collection sets to put it in, top level first, as lr_list_collections writes them ("2026 / Trips"); missing sets are created. Omit for the top level'),
});
const addArgs = z.object({
  collection_id: z.number().int().min(0).optional().describe("the collection's id, from lr_list_collections or lr_create_collection"),
  quick_collection: z.literal(true).optional().describe("true, instead of collection_id: the Quick Collection (Lightroom Classic 16.1)"),
  uuids: uuids(MAX_COLLECTION_PHOTOS),
  remove: z.boolean().optional().describe("true takes the photos out of the collection instead (to undo an add); default false"),
}).refine((a) => (a.collection_id !== undefined) !== (a.quick_collection === true), "give collection_id or quick_collection: true, one of them");
const exportArgs = z
  .object({
    uuids: uuids(MAX_EXPORT_PHOTOS),
    preset: z.string().trim().max(500).optional().describe('a saved Lightroom export preset, by name or "folder/name" as lr_list_export_presets gives them; arguments given here win over it'),
    start_number: z.number().int().min(0).max(1_000_000_000).optional().describe("with a preset that numbers the files: the first number of the whole export instead of the preset's"),
    done_before: z.number().int().min(0).max(1_000_000_000).optional().describe("only to go on after a call that ran out of time: the number its `next` gives. Numbered names then count on, and files the earlier call wrote are not overwritten"),
    folder: folder.optional().describe("the folder to write the files into, made if missing; an absolute path, a leading ~ being the user's home folder. Needed unless the preset names one"),
    format: z.enum(FORMATS).optional().describe("jpeg, png, tiff, jxl (JPEG XL), avif, or original (the photo's own file, never re-rendered; beside a raw Lightroom writes its edits, a virtual copy's own ones included, as .xmp, and masks as .acr). Needed without a preset"),
    quality: z.number().int().min(1).max(100).optional().describe("quality 1-100 of a jpeg, jxl or avif (default 90); each format has its own scale; ignored for the other formats and with lossless"),
    lossless: z.boolean().optional().describe("jxl only: true writes it without loss, several times the size; default false. Refused with jpeg and avif"),
    bit_depth: z.union([z.literal(8), z.literal(16)]).optional().describe("bits per channel, 8 or 16, of a png or tiff (default 8) or jxl (default 16); ignored for the other formats"),
    color_space: z.enum(COLOR_SPACES).optional().describe("the file's color space: sRGB (default, for the web and anyone's screen), DisplayP3, AdobeRGB or ProPhotoRGB (for more editing, with bit_depth 16; looks wrong where profiles are ignored); ignored for original"),
    long_edge: pixels.optional().describe("resize so the long edge is at most this many pixels; wins over width and height; ignored for original"),
    width: pixels.optional().describe("with height: resize to fit inside width x height pixels, keeping the aspect ratio; ignored with long_edge and for original"),
    height: pixels.optional().describe("with width, as above"),
    on_existing: z.enum(["rename", "overwrite", "skip"]).optional().describe('a file of that name already in the folder: rename the new one ("name-2.jpg", default), overwrite it, or skip. Photos of one export that get the same name are all kept, the later ones renamed. A raw and its .xmp and .acr sidecars are one: when any of their names is taken, all are renamed, overwritten or skipped. With overwrite and format original, an older .acr beside the new raw that this export has no file for is renamed to .acr.old'),
    remove_location: z.boolean().optional().describe("the photo's GPS position: true (default) leaves it out of the file, false keeps it; for original it stays, so true is refused there"),
    record: z.boolean().optional().describe("true: also write a record of which file came from which photo (JSON, in LrC-AVG's own folder in Documents, never beside the exports), to find a photo again from the file name a client sends back; default false"),
  })
  // Without a preset both are needed, refused in the words a required field has.
  .superRefine((a, ctx) => {
    if (a.preset !== undefined && a.preset !== "") return;
    if (a.folder === undefined) ctx.addIssue({ code: "invalid_type", expected: "string", path: ["folder"], input: undefined });
    if (a.format === undefined) ctx.addIssue({ code: "invalid_value", values: [...FORMATS], path: ["format"], input: undefined });
  })
  // Refused, not ignored: the user would believe the position is gone.
  .refine((a) => a.remove_location !== true || a.format !== "original", "remove_location is not for format original, which is the photo's own file")
  // Refused, not ignored, as the user would believe it; the other formats lose nothing.
  .refine((a) => a.lossless !== true || (a.format !== "jpeg" && a.format !== "avif"), "lossless is for format jxl; png and tiff always are")
  // Only a lone width or height that would be used is refused. An argument that does not apply is ignored
  // (tools-export.ts exportPayload): a model that fills every optional field could not export while these
  // were refused [handle: docs\reports\phase8.5\clients-probe.json clients[1], OpenCode].
  .refine(
    (a) => a.format === "original" || a.long_edge !== undefined || (a.width === undefined) === (a.height === undefined),
    "give width and height together",
  );
// Issue #139 gap 1: the tokens and refusals are library\capture-date.ts templateProblem.
const template = (isFolder: boolean) =>
  z
    .string()
    .trim()
    .min(1)
    .max(200)
    .superRefine((t, ctx) => {
      const problem = templateProblem(t, isFolder);
      if (problem !== null) ctx.addIssue({ code: "custom", message: problem });
    });
const importArgs = z
  .object({
    source: folder.describe("a photo file, or a folder of them (an absolute path; ~ is the user's home folder)"),
    files: z
      .array(z.string().trim().min(1))
      .min(1)
      .max(MAX_CHOSEN)
      .refine(distinct, "files must differ")
      .optional()
      .describe(`import only these photos of the source folder, 1-${MAX_CHOSEN}, named as lr_browse_files names them (the path below the source, with extension); each keeps its sidecars and paired JPEG. One that is not there refuses the call. Omit to import all`),
    copy_to: folder
      .optional()
      .describe("copy the files here first, keeping their folders below the source, each raw with its .xmp and .acr sidecars, and import the copies (never overwrites; a same-size file already there counts as the copy). Omit to import the files where they are"),
    folder_template: template(true)
      .optional()
      .describe("with copy_to: the folder below copy_to for each file, from its capture date instead of its folder below the source, e.g. \"{yyyy}-{mm}-{dd}\" or \"{yyyy}/{yyyy}-{mm}-{dd}\" (a level per / or \\). Tokens {yyyy} {mm} {dd} {name} (the source file's name without extension)"),
    name_template: template(false)
      .optional()
      .describe("with copy_to: the copy's name without extension (the extension and the sidecars follow it), e.g. \"{yyyy}{mm}{dd}-{name}\"; must hold {name}; no \\ or /"),
    recursive: z.boolean().optional().describe("look in the source's subfolders too (default true)"),
    resume_after: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("to go on after a call that ran out of time: that call's `resume_after` (a source file's path); the call starts with the file after it. Omit to start from the first file"),
    dry_run: z.boolean().optional().describe("true: return `planned` (each file's source, the path it would have, its capture_date and, with copy_to, the `sidecars` copied with it) and copy, import and change nothing; it goes on with resume_after as an import does; default false"),
    stack_gap_seconds: z
      .number()
      .min(0.5)
      .max(60)
      .optional()
      .describe("stack brackets and bursts as they are imported: files next to each other (in path order) whose capture dates lie within this many seconds of the one before form one stack, the first on top; 0.5-60; with dry_run, `groups` lists them. Omit to stack nothing"),
    metadata_preset: z.string().trim().min(1).optional().describe("a metadata preset to apply to each photo as it is imported (copyright, contact, ...): its id or name, from lr_list_presets with kind \"metadata\""),
    develop_preset: z.string().trim().min(1).optional().describe("a Develop preset of Lightroom's to apply to each photo as it is imported: its uuid or name, from lr_list_presets"),
    separate_jpegs: z.boolean().optional().describe("true: import a JPEG beside a raw of the same name as a photo of its own too; default false: it stays the raw's sidecar"),
  })
  .refine((a) => a.copy_to !== undefined || (a.folder_template === undefined && a.name_template === undefined), "folder_template and name_template need copy_to");

const denoiseArgs = z.object({
  uuids: uuids(100),
  amount: z.number().int().min(1).max(100).describe("Denoise amount, 1-100, as Lightroom's Detail panel shows it (50 is its default)"),
});

export const META_WRITE =
  "Tell the user what will change before calling. Runs only between editing sessions. If Lightroom stops answering, the call stops and the " +
  "error lists what was done.";

export const FILE_DEFS: ToolDef[] = [
  {
    name: "lr_create_collection",
    groups: ["library", "culling"],
    title: "Create a collection",
    description:
      "Create a collection (not a smart collection), at the top level or inside collection sets, which are created when missing. If one of " +
      "that name is already there (case aside), it is returned with `created` false and nothing is made. Returns its id, for " +
      `lr_add_to_collection and lr_search_photos' collection_id. Set names containing "/" cannot be given. lr_create_smart_collection makes a smart one, lr_delete_collection deletes one. ${META_WRITE}`,
    schema: createArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.createCollection(args as z.infer<typeof createArgs>),
  },
  {
    name: "lr_add_to_collection",
    groups: ["library", "culling"],
    title: "Add photos to a collection",
    description:
      "Put photos named by uuid into a collection named by id, or into the Quick Collection, or take them out with remove: true. Refused for a smart collection. Returns " +
      "the photos `added` (or `removed`), those `unchanged` (already as asked), `not_found` (no photo has that uuid) and `not_taken` (Lightroom " +
      `read them back unchanged). Lightroom does not tell what the Quick Collection holds: the answer then lists those sent, not which were there before. Only collection membership changes, never the photos. ${META_WRITE}`,
    schema: addArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.addToCollection(args as z.infer<typeof addArgs>),
  },
  {
    name: "lr_export_photos",
    groups: ["files"],
    title: "Export photos to a folder",
    description:
      "Export photos named by uuid, with their Lightroom edits, to files in a folder: JPEG, PNG, TIFF, JPEG XL, AVIF (sRGB unless color_space says otherwise, no output sharpening) or the " +
      "original file (for a raw with its Develop settings in an .xmp beside it, so each virtual copy gives a raw with that copy's look; `copy_name` says which); full size, or resized by long_edge or to fit width x height. `preset` uses a saved Lightroom export preset: its naming, colour space, output sharpening, metadata options, sizing and watermark as far as the SDK has a setting for them (arguments given win, and the sRGB and no-sharpening above are what applies without one). The result lists `applied`, `overridden` (arguments that beat the preset) and `not_applied`: tell the user what was not applied. The GPS position is left out even if the preset keeps it, and a preset never overwrites a file. Passing a preset's settings on has not yet been tried in Lightroom, a watermark included. The files keep the photo's metadata, but its GPS position only with remove_location: false (or format original): say so when the user wants it kept. Each photo's `files` give the paths written, and whether a " +
      `name already there was renamed, overwritten or skipped; \`old_sidecars\` names an older .acr or .xmp found beside a raw it overwrote, with \`renamed_to\` or why it was \`left\`: tell the user. Ask for \`record\` when the files go to a client; its path is in \`record\` (a run continued with done_before writes one file a call). lr_list_export_presets says what a preset carries: check its privacy_losses first. Writes only into that folder; the catalog and the photos are unchanged. ${AS_USUAL} ${TIMED} ${META_WRITE}`,
    schema: exportArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.exportPhotos(args as z.infer<typeof exportArgs>),
  },
  {
    name: "lr_import_photos",
    groups: ["files"],
    title: "Import photos into the catalog",
    description:
      "Import a photo file, or the photo files in a folder (raw, DNG, JPEG, TIFF, PNG, HEIC, PSD), into the Lightroom catalog: where they " +
      "are, or copied first into copy_to (do that for a memory card). A file the catalog already holds at that path is not imported again " +
      "(`already_in_catalog`, with its uuid); a photo imported earlier from another path is not recognised. A JPEG beside a raw (not DNG) of exactly the same name is left out: counted in `skipped_sidecar_jpegs`, copied with the raw by copy_to (`sidecar_jpegs_differ`: another JPEG is there, kept), listed with a raw that fails (`sidecar_jpegs`), and refused as `source` (PAIRED_JPEG); separate_jpegs: true imports it. Returns the uuids, each with its source file, its path in the catalog and capture_time, for " +
      "lr_add_to_collection, lr_set_keywords and the other tools. With copy_to, folder_template and name_template sort and rename the copies by capture " +
      "date, which the engine reads from NEF, CR3, RAF, DNG and the other TIFF-based raws, TIFF and JPEG; a file it cannot read (HEIC, PNG, PSD) fails " +
      "alone with NO_CAPTURE_DATE. stack_gap_seconds stacks each group of frames shot close together (a file with no " +
      "date it can read joins none); a photo the catalog held already is not stacked (`not_stacked`): stacking photos already in the catalog, and " +
      "unstacking, have no plugin call (Photo > Stacking in Lightroom). dry_run: true shows where each file would go and changes nothing. metadata_preset and develop_preset are applied to the photos in `imported` only, never to those in `already_in_catalog`; the answer names them, a dry run's too, and an unknown or ambiguous one is refused before anything is copied. A Develop preset came on as saved in a check on Lightroom 16.1, also when the preset had last been used at 40 percent. The import does not compute a preset's AI masks: after it, call lr_update_ai_settings with the uuids in `imported` (6.9 s for one sky mask in that check), else a mask does not show until the first export and Lightroom asks for an AI update. LrC-AVG's own checkpoints cannot be used here. `in_lightroom` names the folders Lightroom lists the photos under: with folder_template that is each day's folder, not the one above; do what `next` says so that the user finds them. lr_remove_photos removes photos from " +
      `the catalog again. ${AS_USUAL} ${TIMED} Here \`resume_after\` comes with \`not_yet\`: pass it back to go on ` +
      `from the next file. ${META_WRITE}`,
    schema: importArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.importPhotos(args as z.infer<typeof importArgs>),
  },
  {
    name: "lr_apply_denoise",
    groups: ["develop"],
    title: "Apply AI Denoise",
    description:
      "Turn on Lightroom's AI Denoise (Detail panel) at `amount` on photos named by uuid, or change the amount where it is on; Lightroom Classic 14.5 or later. " +
      "For each photo Lightroom switches to Develop and selects it, then the module and the selection are put back once (`selection_restored` false: they were not, tell the user). Each photo's `status`: applied, " +
      "amount_changed (`previous_amount`), unchanged (already at that amount), skipped (Lightroom says Denoise is not available for it, `reason`) or " +
      "failed (`reason`; Lightroom can show a change and not save it while it still computes: try again later). A changed photo first gets a snapshot " +
      "(`snapshot`, \"AVG pre-denoise …\"), which puts it back. Lightroom computes Denoise in the background, about 10 s a photo. Not while a session is open. " +
      `${TIMED}`,
    schema: denoiseArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.applyDenoise(args as z.infer<typeof denoiseArgs>),
  },
];
