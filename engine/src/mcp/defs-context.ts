// The MCP definitions of the context tools (tools-context.ts).

import { z } from "zod";
import { FRAME, MEASURED, TIMED, box, longEdge, noArgs, sessionId, target, type ToolDef } from "./defs-shared.js";
import { DEFAULT_LONG_EDGE, MAX_LONG_EDGE, MIN_LONG_EDGE } from "./tools-shared.js";
import { MAX_SHEET_PHOTOS, SHARPNESS_NOTE, SHEET_CELL_LONG_EDGE, getContactSheet } from "./tools-sheet.js";
import { MAX_STATS_PHOTOS, STATS_LONG_EDGE } from "./tools-stats.js";

const sessionTarget = target.describe(
  'with session_id, in Variants mode: the photo, "A", "B", "C" or "master" (default: the photo the last session call worked on, the pick once there is one)',
);
const previewArgs = z.object({
  long_edge: longEdge.describe(`Preview long edge in pixels, ${MIN_LONG_EDGE}-${MAX_LONG_EDGE} (default: the open session's, else the preview size of the Plug-in Manager page, else ${DEFAULT_LONG_EDGE}).`),
  session_id: sessionId.optional().describe("render the session's photo, with its region metrics; refused if another photo is selected; ignored when no session is open"),
  target: sessionTarget,
  region: box.optional().describe(`return a crop of this box {x, y, w, h} in ${FRAME}, exported large enough to show it at up to 100 %; see effective_scale`),
  uuid: z.string().min(1).optional().describe("render this photo (a uuid from lr_search_photos, lr_get_selected_photos or lr_import_photos), selected or not; the selection is not touched; not with session_id"),
  quality: z
    .enum(["exact", "fast"])
    .optional()
    .describe('"exact" (default): the export, about 3 s. "fast": Lightroom\'s cached preview, quicker but possibly stale (source "thumbnail", stale_possible true); for browsing, not for judging an edit; right after an edit Lightroom sends no cached preview, so "fast" returns the export instead (fast_fallback says so); not with session_id, target or region'),
});
const metricsArgs = z.object({ session_id: sessionId.optional(), target: sessionTarget });
const statsArgs = z.object({
  uuids: z.array(z.string().min(1)).min(1).max(MAX_STATS_PHOTOS).describe(`1-${MAX_STATS_PHOTOS} photo uuids (from lr_search_photos or lr_get_selected_photos)`),
  color_boxes: z
    .array(z.object({ uuid: z.string().min(1), box }))
    .min(1)
    .max(MAX_STATS_PHOTOS)
    .refine((b) => new Set(b.map((x) => x.uuid)).size === b.length, "one box per photo")
    .optional()
    .describe(`where the same thing (a face, a dress) is on each photo, a box in ${FRAME}; the first photo given here is the one the others are compared with`),
}).refine((a) => a.color_boxes?.every((b) => a.uuids.includes(b.uuid)) ?? true, { path: ["color_boxes"], message: "every color_boxes uuid must be among uuids" });
const sheetArgs = z.object({
  uuids: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_SHEET_PHOTOS)
    .refine((u) => new Set(u).size === u.length, "uuids must be distinct")
    .describe(`1-${MAX_SHEET_PHOTOS} distinct photo uuids (from lr_search_photos or lr_get_selected_photos), in the order the cells are numbered`),
  keepers: z.array(z.string().min(1)).optional().describe("which of `uuids` to mark KEEP on the sheet, for example lr_find_duplicates' suggested_keeper"),
  quality: z.enum(["fast", "exact"]).optional().describe('"fast" (default): Lightroom\'s cached previews; "exact": the exact export of each photo'),
}).refine((a) => a.keepers?.every((k) => a.uuids.includes(k)) ?? true, { path: ["keepers"], message: "keepers must be among uuids" });

export const CONTEXT_DEFS: ToolDef[] = [
  {
    name: "lr_get_active_photo_context",
    groups: ["core"],
    title: "Active photo context",
    description:
      "Describe the photo selected in Lightroom Classic: file, GPS position (`gps`, null for none; `gps_altitude` in meters, `gps_direction` the camera's direction in degrees), EXIF (ISO, shutter in seconds, aperture, focal length, lens, camera), " +
      "rating/label/pick, process version, camera profile, and every Develop setting under its canonical name " +
      "(`settings`; these names are the ones lr_step takes). `pipeline` is \"raw\" (camera raw files) or \"rendered\" (JPEG, TIFF, " +
      "PNG, PSD, HEIC, AVIF and other non-raw files): `white_balance_unit` says what temperature and tint mean on this photo, " +
      "Kelvin on raw, a relative -100..100 on rendered. Rendered photos have their own profiles (Color, Monochrome). A file with one grey channel has neither white balance nor profile (`grey_note`; `white_balance_unit` null). Also says whether a session is open on it, and which Lightroom " +
      "version runs (`lightroom`; tell the user its `notices`, empty when the version is supported and tested). `left_open` lists sessions an engine " +
      "that stopped (the AI client closed or restarted it) left open, with `left_open_note`: ask the user, for each, to revert, accept or " +
      "abandon it, and end it with lr_end_session. " +
      "`active_sources` is what is open in Lightroom (as in lr_get_catalog_info) and `selected_count` how many photos are selected. `active_photo_note`: the active photo is not one " +
      "the last calls were about; ask the user before you change it. Changes nothing.",
    schema: noArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools) => tools.getActivePhotoContext(),
  },
  {
    name: "lr_get_preview",
    groups: ["core"],
    title: "Preview of the active photo",
    description:
      `Render the photo selected in Lightroom with its current Develop settings (a JPEG export, in the session's or the settings page's quality, ` +
      "which takes about 3 seconds) and return it as an image, with its uuid, SHA-256 hash, size, metrics and timings. " +
        "With `uuid`: that photo instead, without selecting it (to look through a shoot, for culling or keywording). " +
      "With `session_id`: the session's photo (refused with TARGET_CHANGED if another photo is selected) and its region metrics; " +
      "in Variants mode `target` names the copy, which is selected in Lightroom first. " +
      `With \`region\` (a box in ${FRAME}, as mask geometry and lr_set_regions are): a crop of that box for judging sharpness, noise or fringing; the photo is exported larger (up to 4096 px) ` +
      "so the crop fills `long_edge`, never enlarged; `effective_scale` = output pixels per photo pixel (1 = 100 %). With `region`, " +
      "the result's `metrics` describe the whole export (`metrics_scope` \"frame\") and `crop_metrics` the requested box, both " +
      "measured at export resolution. Changes nothing. " +
      MEASURED,
    schema: previewArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.getPreview(args as z.infer<typeof previewArgs>),
  },
  {
    name: "lr_get_metrics",
    groups: ["culling", "develop"],
    title: "Metrics of the last preview",
    description:
      "Return the full metrics of the last preview (the open session's, of `target` in Variants mode, or else this engine's last render): the metrics " +
      "lr_get_preview returns plus 256-bin luma, red, green and blue histograms, without rendering again. The histograms count " +
      "pixels at the measured size (`measured_long_edge` in a session with measure_long_edge, else the preview's). " +
      MEASURED,
    schema: metricsArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.getMetrics(args as z.infer<typeof metricsArgs>),
  },
  {
    name: "lr_get_photo_stats",
    groups: ["culling", "develop"],
    title: "Metrics of several photos",
    description:
      `Measure up to ${MAX_STATS_PHOTOS} photos named by uuid, without a session and without selecting them: each is exported at ${STATS_LONG_EDGE} px ` +
      "(about 1-3 s a photo) and measured. Returns `photos` in the order given, each with `metrics` (the summary lr_get_preview returns, " +
      "sharpness included) or its own `error`. For culling: compare sharpness and exposure across frames of one scene. " +
      "`color_boxes` measures one color across the photos (the same person's skin, the same dress): each photo's `color` has `lab` from one small, even patch in its box and `delta_e_00`, " +
      "how far it is from the first box's photo (`total`, and `color` without lightness; lr_help section 4 has the scale). It checks consistency between these photos only: never correct skin toward an ideal tone. Returns no images. " +
      `Not while a session is open. Changes nothing. ${TIMED} ${MEASURED}`,
    schema: statsArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.getPhotoStats(args as z.infer<typeof statsArgs>),
  },
  {
    name: "lr_get_contact_sheet",
    groups: ["culling"],
    title: "Contact sheet of several photos",
    description:
      `Show up to ${MAX_SHEET_PHOTOS} photos named by uuid in one image: a grid with cells numbered 1-${MAX_SHEET_PHOTOS} in the order given, ` +
      `each rendered at ${SHEET_CELL_LONG_EDGE} px and fitted into its cell (the sheet is at most 2000 px), without a session and without selecting them. ` +
      "For culling and keywording a shoot one sheet at a time. Returns `cells` in the order given, each with `n` (its number on the sheet), `uuid`, `source`, " +
      "`stale_possible` and `metrics` (the summary lr_get_preview returns, sharpness included); `keepers` get the word KEEP beside the number and `keeper: true`; a photo that fails is left off the sheet and listed in `failed` " +
      'with its `n` and error. quality "fast" (default): Lightroom\'s cached previews, quick but possibly stale; a photo with no cached preview (right after an edit) ' +
      'is the exact export, and its cell says so in `fast_fallback`. quality "exact": every cell is the exact export (about 1-3 s a photo, so often 10-15 a call; the rest come back as `not_yet`). ' +
      `${SHARPNESS_NOTE} Not while a session is open. Changes nothing. ${TIMED} ${MEASURED}`,
    schema: sheetArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(getContactSheet, args as z.infer<typeof sheetArgs>),
  },
];
