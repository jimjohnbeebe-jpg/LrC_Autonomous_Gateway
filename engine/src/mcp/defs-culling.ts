// The MCP definitions of issue #309 group 3's culling tools: lr_find_duplicates (tools-duplicates.ts) and
// lr_suggest_corrections (tools-corrections.ts). Upstream's names: find_duplicate_groups, suggest_corrections
// [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/tool-contracts.ts].

import { z } from "zod";
import { MAX_CHOSEN } from "../library/index.js";
import { boxProblem } from "../metrics/index.js";
import { MAX_SHEET_CELLS } from "../preview/index.js";
import { folder } from "./defs-files.js";
import { AS_USUAL, FRAME, type ToolDef } from "./defs-shared.js";
import { browseFiles } from "./tools-browse.js";
import { suggestCorrections } from "./tools-corrections.js";
import { DEFAULT_MAX_DISTANCE, DEFAULT_WINDOW_SECONDS, MAX_DUPLICATE_PHOTOS, findDuplicates } from "./tools-duplicates.js";

const duplicatesArgs = z.object({
  uuids: z
    .array(z.string().min(1))
    .min(2)
    .max(MAX_DUPLICATE_PHOTOS)
    .refine((u) => new Set(u).size === u.length, "uuids must be distinct")
    .describe(`2-${MAX_DUPLICATE_PHOTOS} distinct photo uuids (from lr_search_photos or lr_get_selected_photos)`),
  time_window_seconds: z.number().min(0).max(86400).optional().describe(`photos of a group were taken at most this many seconds apart (default ${DEFAULT_WINDOW_SECONDS})`),
  max_distance: z.number().int().min(0).max(64).optional().describe(`how many of the 64 bits of two photos' picture hashes may differ (default ${DEFAULT_MAX_DISTANCE}); lower = more alike`),
});
const correctionsArgs = z.object({ uuid: z.string().min(1).describe("the photo's uuid (from lr_search_photos, lr_get_selected_photos or lr_get_active_photo_context)") });
const name = z.string().trim().min(1);
const browseArgs = z.object({
  source: folder.describe("the folder to look through, such as the card's DCIM folder, or one photo file (an absolute path on this computer; ~ is the user's home folder)"),
  files: z
    .array(name)
    .min(1)
    .max(MAX_CHOSEN)
    .refine((f) => new Set(f).size === f.length, "files must differ")
    .optional()
    .describe("only these photos of the folder, named as an earlier call named them; one name gives one large picture"),
  recursive: z.boolean().optional().describe("look in the folder's subfolders too (default true)"),
  group: z.boolean().optional().describe(`true: frames next to each other, taken within ${DEFAULT_WINDOW_SECONDS} seconds and alike, share one cell; default false`),
  after: name.optional().describe("to go on: the `after` the last call returned"),
  region: z
    .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
    .superRefine((b, ctx) => {
      const problem = boxProblem(b);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .optional()
    .describe("with one photo: only this part of it at up to its full size, to judge focus: {x, y, w, h}, 0-1 of the upright picture from its top-left corner"),
});

export const CULLING_DEFS: ToolDef[] = [
  {
    name: "lr_browse_files",
    groups: ["culling", "files"],
    title: "Look through a card before import",
    description:
      `Look at photos on a card or in a folder before they are imported; works with Lightroom closed. A folder gives a numbered contact sheet of up to ${MAX_SHEET_CELLS} cells and \`cells\` (n, file, captured, \`beside\`: its .xmp, .acr or paired JPEG); ` +
      "call again with `after` until `next` is gone. One photo gives one large picture, with `region` a part of it at full size to judge focus. A raw shows the JPEG the camera put in it (`camera_jpeg`), with the camera's look, not Lightroom's: for choosing " +
      "photos only, never to judge or plan an edit. With group: true a burst is one cell, labelled with its count (\"3  X7\"), showing its sharpest frame (`sharpest`: \"clear\", or \"close\" when another is nearly as sharp); `frames` lists all of them, " +
      "and `suggested` names one photo per cell, but every frame where `different_exposures` says it may be a bracket. It is measured, not judged: it knows nothing of eyes, faces or expression, and a focus stack looks like a burst. " +
      "Show a burst's own frames with files = its `frames`. Let the user decide, then import with lr_import_photos: the same source, and files = the names they chose. A photo that cannot be shown is in `failed` and can still be imported: tell the user. " +
      "It reads only photo files, writes nothing and never touches the catalog, so it does not know what was imported before. " +
      AS_USUAL,
    schema: browseArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof browseArgs>) => browseFiles(ctx, a), args as z.infer<typeof browseArgs>),
  },
  {
    name: "lr_find_duplicates",
    groups: ["culling"],
    title: "Find near-identical photos and exposure brackets",
    description:
      "Group near-identical photos of a burst, and list exposure brackets apart: in a group EVERY two photos were taken within time_window_seconds and look alike (max_distance). Each of `groups` lists its " +
      "`photos` best first, by `sharpness_evened`, then least clipping (`clipped_pct`), with `suggested_keeper` (or null), `needs_review` and `review_reasons`: tie, same_capture (the best " +
      "are copies of one file, whose focus is the same: the choice is between edits, so no keeper), small_sharpness_gap (under 10 %), more_clipping (than another in the group), different_preview_sizes, " +
      "incomplete. A photo with far more clipping than another comes last. Sharpness is measured on the EDITED photo: `sharpness` rises with brightness and contrast, `sharpness_evened` has exposure evened out, but " +
      "texture, clarity, sharpening, noise and blur edits still change both. The keeper is a measurement, not a judgement: it " +
      "knows nothing of eyes, faces or expression. Show each group with lr_get_contact_sheet (`keepers` marks the suggestions) and let the user decide before you flag anything. " +
      "Virtual copies of a photo group with it (`copy_name`). `brackets`: frames of one scene shot at different exposures, whatever the limits, each with `frames` from dark to bright (`ev`: stops above the darkest) and `merges`, the HDR files made of them, known by the \"-HDR\" in Lightroom's file name. They are left out of `groups` and get no keeper: a bracket's frames belong together. Its `review_reasons`: no_bracket_bias (the camera noted no bracketing; the shutter speeds are a stop or more apart), picture_unclear (too dark or bright to compare the pictures), incomplete. `ungrouped` have no near-identical photo; `failed` could not be compared, for example with no capture time. " +
      "Uses Lightroom's cached previews, or the exact export where there is none. After about 30 seconds it stops: `complete` is then false, no keeper is suggested, and `next` says to call " +
      "again with ALL the uuids, which goes on where it stopped. When the user leaves the limits to habit (\"as usual\"), read lr_get_memory (stage \"culling\") before this call. Not while a session is open. Changes nothing.",
    schema: duplicatesArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof duplicatesArgs>) => findDuplicates(ctx, a), args as z.infer<typeof duplicatesArgs>),
  },
  {
    name: "lr_suggest_corrections",
    groups: ["develop"],
    title: "Look for dust, a tilted horizon, leaning lines",
    description:
      "Look for three things in an exact export of one photo named by uuid, and return it with them marked: dust (pink rings), a tilted horizon (gold) and two leaning verticals (cyan). " +
      `Positions are in ${FRAME}. They are guesses from the pixels: a bird or a repeated pattern such as windows can look like dust, a shoreline or a hill like a horizon. Check each on the image (lr_get_preview with a region) and ` +
      "ask the user before you act on one. `dust`: dark spots on smooth areas, at most 12, `radius` in shares of the long edge; Lightroom gives plug-ins no way to remove dust, so the user does it by hand with " +
      "the Remove tool. `horizon`: `degrees` it falls to the right, and `lr_crop`, the box and angle that level it and keep the photo's crop, to pass to lr_crop as they are, with uuids outside a session. " +
      "`verticals`: `lr_set_upright_guides`, the guides to pass to that tool as they are. `pick_two` comes instead when it is not sure: single lines with letters, of which you pick two of one building as its `reason` says. Use one of the two, then call this again: each changes the other. `not_usable` in place of either says why " +
      "it cannot be passed on; null: none sure, and `pick_two` or `no_verticals` says what was seen and why it was not enough. Not while a session is open. Changes nothing.",
    schema: correctionsArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(suggestCorrections, args as z.infer<typeof correctionsArgs>),
  },
];
