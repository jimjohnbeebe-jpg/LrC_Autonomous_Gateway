// The MCP definitions of GitHub issue #309's Develop panel tools (tools-develop-panels.ts): lr_set_lens_blur,
// lr_edit_point_colors and lr_spots; and of issue #356's lr_set_reflection_removal.

import { z } from "zod";
import { BOKEH, SDR_NAMES } from "../params/index.js";
import { DESTRUCTIVE, PER_PHOTO, WRITE, uuid, uuids } from "./defs-develop.js";
import { swatch } from "./defs-masks.js";
import { TIMED, type ToolDef } from "./defs-shared.js";
import { setHdr, type SetHdrArgs } from "./tools-hdr.js";
import { editPointColors, setLensBlur, setReflectionRemoval, spots, type EditPointColorsArgs, type SetLensBlurArgs, type SetReflectionRemovalArgs, type SpotsArgs } from "./tools-develop-panels.js";

// Lens Blur's 0-100 and the focus range's 0-100 [upstream claim: Automaat/lightroom-mcp c1cda03, tool-contracts.ts and
// HandlerLensBlur.lua validate]; the SDK reference gives no range for these parameters.
const percent = (what: string) => z.number().min(0).max(100).optional().describe(`${what}, 0-100`);
const lensBlurArgs = z
  .object({
    uuids: uuids(25),
    active: z.boolean().optional().describe("Lens Blur on or off; any other setting turns it on, unless this is false: then the settings are stored and it is left off"),
    amount: percent("the blur amount"),
    cat_eye: percent("Cat Eye, how much the highlights near the edges narrow"),
    highlights_boost: percent("Boost, how bright blurred highlights get"),
    focal_range: z
      .object({ near: z.number().min(0).max(100), far: z.number().min(0).max(100) })
      .refine((r) => r.near <= r.far, "near must be at most far")
      .optional()
      .describe("the depths that stay sharp, 0-100, near at most far; 0 is nearest the camera"),
    bokeh: z.enum(BOKEH).optional().describe("the shape of blurred highlights"),
  })
  .refine((a) => Object.entries(a).some(([k, v]) => k !== "uuids" && v !== undefined), "give at least one Lens Blur setting");
const pointColorsArgs = z.object({
  uuids: uuids(25),
  action: z.enum(["add", "update", "delete", "clear"]),
  index: z.number().int().min(1).max(8).optional().describe("update, delete: the swatch, 1 = the first in lr_get_metadata raw: true `develop.point_colors`"),
  swatch: swatch.optional(),
});
// The range, the qualities and the defaults [handle: API Reference 16.1, modules\LrDevelopController.html:2683-2695].
const reflectionArgs = z
  .object({
    uuids: uuids(25),
    active: z.boolean().describe("Reflection Removal on or off"),
    amount: z.number().int().min(-100).max(100).optional().describe("-100 to 100, with active true; left out: 100 when it is turned on, else as it is"),
    quality: z.enum(["preview", "standard", "best"]).optional().describe("with active true; left out: preview when it is turned on, else as it is"),
  })
  .refine((a) => a.active || (a.amount === undefined && a.quality === undefined), "amount and quality only go with active: true");
const sdr = z.number().int().min(-100).max(100).optional();
const hdrArgs = z
  .object({
    uuids: uuids(25),
    active: z.boolean().optional().describe("HDR editing on or off; left out: as it is"),
    limit: z.number().min(1).max(8).optional().describe("the HDR limit, how much brighter than SDR white the edit may get, 1-8"),
    sdr: z.strictObject(Object.fromEntries(SDR_NAMES.map((n) => [n, sdr]))).optional().describe("sliders of the SDR version, -100 to 100, each absolute; only the ones to change"),
    match_sdr: z.literal(true).optional().describe("one photo: tune brightness, contrast, highlights, shadows and whites of the SDR version until it looks like the edit without HDR"),
    max_renders: z.number().int().min(8).max(16).default(12).describe("match_sdr: the most renders, 8-16"),
  })
  .refine((a) => a.active !== undefined || a.limit !== undefined || a.sdr !== undefined || a.match_sdr !== undefined, "give active, limit, sdr or match_sdr")
  .refine((a) => a.active !== false || (a.limit === undefined && a.sdr === undefined && a.match_sdr === undefined), "limit, sdr and match_sdr need HDR on")
  .refine((a) => !a.match_sdr || (a.sdr === undefined && a.uuids.length === 1), "match_sdr takes one photo and sets the SDR sliders itself: leave sdr out");
const spotsArgs = z.object({
  uuid,
  action: z.enum(["list", "set_opacity", "delete"]),
  index: z.number().int().min(1).optional().describe('set_opacity, delete: the spot, 1 = the first in action "list"'),
  id: z.string().min(1).optional().describe('set_opacity, delete: that spot\'s id from action "list"'),
  opacity: z.number().min(0).max(1).optional().describe("set_opacity: 0-1"),
  confirm: z.literal(true).optional().describe("delete: must be true, the user agreed to remove this spot"),
});

const STATUS =
  "`status`: applied, unchanged (it was so already), not_taken (Lightroom did not store it as asked, so the photo was put back from its snapshot; `put_back` says whether that worked), skipped or failed, with `reason`.";

export const PANEL_DEFS: ToolDef[] = [
  {
    name: "lr_set_lens_blur",
    groups: ["develop"],
    title: "Set Lens Blur",
    description:
      "Set Develop's Lens Blur on photos named by uuid: on or off, amount, bokeh shape, Cat Eye, Boost and the range of depths that stays sharp, each absolute. Give at least one. " +
      "Turning it on can make Lightroom compute a depth map, which can take a while, so do a few photos at a time. A focal_range also runs Lightroom's AI update on the photo, which recomputes its other AI edits that are out of date. " +
      `Each photo gives \`lens_blur\` before and after. ${STATUS} ${PER_PHOTO} Needs Lightroom Classic 13.3 or later. Show the user the result. ${TIMED}`,
    schema: lensBlurArgs,
    annotations: WRITE,
    run: (tools, args) => tools.call(setLensBlur, args as SetLensBlurArgs),
  },
  // Negative amounts are Adobe's range; what they show is [unverified]. A change took 11 to 24 s [handle: docs\reports\phase11\AI-PANELS-356.md, run 2].
  {
    name: "lr_set_reflection_removal",
    groups: ["develop"],
    title: "Set Reflection Removal",
    description:
      "Set Develop's Reflection Removal, for photos taken through glass, on photos named by uuid: on or off, amount and quality. It sets that state, so calling it again with the same values changes nothing. " +
      "Lightroom may still be computing the result when the call returns, so do a few photos at a time. A photo Lightroom does not support it for is skipped. " +
      `Each photo gives \`reflection_removal\` before and after, as the Develop panel shows it. ${STATUS} ${PER_PHOTO} Needs Lightroom Classic 14.5 or later. Show the user the result. ${TIMED}`,
    schema: reflectionArgs,
    annotations: WRITE,
    run: (tools, args) => tools.call(setReflectionRemoval, args as SetReflectionRemovalArgs),
  },
  {
    name: "lr_set_hdr",
    groups: ["develop"],
    title: "Set HDR editing",
    description:
      "Turn Develop's HDR editing on or off on photos named by uuid, and set its limit and the sliders of the SDR version, the one ordinary screens and JPEGs show. " +
      "Turning HDR on changes how the photo looks in SDR. With match_sdr the SDR version is tuned to look like the edit without HDR again: the photo is rendered up to max_renders times, which takes up to a minute, and a picture comes back with the edit without HDR, the SDR version as it was and as tuned; `match` has the difference before and after (mean CIEDE2000 over the picture; 1 is about what an eye can see) and why it stopped. " +
      "Previews and metrics always show the SDR version, never the brighter HDR one: the user judges that on an HDR screen in Lightroom. " +
      `Each photo gives \`hdr\` before and after and \`also_moved\`, every other Develop key that changed (the four Extended… point curves come and go with HDR). \`status\`: applied, unchanged, skipped, or failed: then the photo was put back from its snapshot (\`put_back\`), with \`reason\`. ${PER_PHOTO} Show the user the result. ${TIMED}`,
    schema: hdrArgs,
    annotations: WRITE,
    run: (tools, args) => tools.call(setHdr, args as unknown as SetHdrArgs),
  },
  {
    name: "lr_edit_point_colors",
    groups: ["develop"],
    title: "Edit Point Color",
    description:
      "Change the photo's own Point Color swatches (Color Mixer > Point Color), up to 8: add one, update or delete one by index, or clear them all. " +
      "A mask's swatches are lr_edit_mask's. add needs swatch with src_hue, src_sat and src_lum; update needs only the fields to change. With more than one photo, index means that place in each photo's own list. " +
      `Each photo gives \`point_colors\` before and after. ${STATUS} ${PER_PHOTO} Show the user the result. ${TIMED}`,
    schema: pointColorsArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(editPointColors, args as EditPointColorsArgs),
  },
  {
    name: "lr_spots",
    groups: ["develop"],
    title: "List, fade or delete Remove spots",
    description:
      'The Remove tool\'s spots on one photo. "list" gives each spot\'s index, id, type (heal_patchmatch is Remove, heal, clone), opacity 0-1 and, where Lightroom stores them, fill and `at` (x, y of its first brush dab, 0-1). ' +
      '"set_opacity" sets one spot\'s opacity, on type heal only. "delete" removes one spot and needs confirm: true: ask the user first. "set_opacity" and "delete" need the spot\'s index and id as listed; a spot at that index with another id is refused, since deleting a spot renumbers the ones after it. An applied change gives `spots`, the new list; otherwise list again. No spot can be added. ' +
      `Every action opens the photo in Develop. ${STATUS} ${PER_PHOTO} Needs Lightroom Classic 14.1 or later. Show the user the result. ${TIMED}`,
    schema: spotsArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(spots, args as SpotsArgs),
  },
];
