// The MCP definitions of GitHub issue #309's Develop panel tools (tools-develop-panels.ts): lr_set_lens_blur,
// lr_edit_point_colors and lr_spots; of issue #427's lr_match_color (tools-match-color.ts); and of issue #356's lr_set_reflection_removal.

import { z } from "zod";
import { BOKEH } from "../params/index.js";
import { DESTRUCTIVE, PER_PHOTO, WRITE, uuid, uuids } from "./defs-develop.js";
import { swatch } from "./defs-masks.js";
import { TIMED, box, type ToolDef } from "./defs-shared.js";
import { editPointColors, setLensBlur, setReflectionRemoval, spots, type EditPointColorsArgs, type SetLensBlurArgs, type SetReflectionRemovalArgs, type SpotsArgs } from "./tools-develop-panels.js";
import { MAX_MATCH_PHOTOS, matchColor, type MatchColorArgs } from "./tools-match-color.js";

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
const place = z.object({ uuid: z.string().min(1), box });
const matchArgs = z
  .object({
    reference: place.describe("the photo whose color the others get, and where the thing is on it"),
    photos: z.array(place).min(1).max(MAX_MATCH_PHOTOS).refine((p) => new Set(p.map((x) => x.uuid)).size === p.length, "one box per photo").describe("up to 9 photos, each with where the same thing is on it: look at each photo first, a box from another photo is wrong as soon as the thing moved"),
    tolerance: z.number().min(1).max(10).default(2).describe("the CIEDE2000 difference to stop at; 2 is hard to see side by side"),
    max_renders: z.number().int().min(3).max(8).default(6).describe("the most renders of one photo, the first measurement included"),
    lightness: z.boolean().default(true).describe("false: match hue and saturation and leave lightness alone, for a thing in sun on one photo and in shade on another, and for skin"),
    range: z.number().min(0).max(1).default(0.5).describe("how far around the color the change reaches in the photo; smaller spares similar colors"),
  })
  .refine((a) => a.photos.every((p) => p.uuid !== a.reference.uuid), { path: ["photos"], message: "the reference photo itself is not changed: leave it out of photos" });
// The range, the qualities and the defaults [handle: API Reference 16.1, modules\LrDevelopController.html:2683-2695].
const reflectionArgs = z
  .object({
    uuids: uuids(25),
    active: z.boolean().describe("Reflection Removal on or off"),
    amount: z.number().int().min(-100).max(100).optional().describe("-100 to 100, with active true; left out: 100 when it is turned on, else as it is"),
    quality: z.enum(["preview", "standard", "best"]).optional().describe("with active true; left out: preview when it is turned on, else as it is"),
  })
  .refine((a) => a.active || (a.amount === undefined && a.quality === undefined), "amount and quality only go with active: true");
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
    name: "lr_match_color",
    groups: ["develop"],
    title: "Match one color across photos",
    description:
      "Make one thing the same color in several photos (\"this dress the same red in all of them\"): its color is measured in the reference photo, then in each photo a Point Color swatch is adjusted, rendered and measured again until the difference is small or stops shrinking. " +
      "Each photo gives `difference` (CIEDE2000) before and after, `renders` and `status`: matched (within tolerance), closer (kept, but not within it), already (nothing to do), put_back (it did not get closer, so the photo is as it was), too_gray (no hue to select), skipped or failed, with `reason`. " +
      "`elsewhere_changed_pct` is how much of the rest of the picture changed as well: tell the user when there is an `elsewhere_note`. Returns the boxes cut out, reference first, before and after. Name the photos that were not matched. " +
      "Do the overall exposure and white balance first. For skin, use it only to make the same person consistent between photos, with lightness false; never toward an ideal tone. " +
      `${PER_PHOTO} Needs Lightroom Classic 13.2 or later. ${TIMED}`,
    schema: matchArgs,
    annotations: WRITE,
    run: (tools, args) => tools.call(matchColor, args as MatchColorArgs),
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
