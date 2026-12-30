// The MCP definitions of GitHub issue #309's Develop panel tools (tools-develop-panels.ts): lr_set_lens_blur and
// lr_edit_point_colors; of issue #427's lr_match_color (tools-match-color.ts); and of issue #356's lr_set_reflection_removal.

import { z } from "zod";
import { BOKEH, SDR_NAMES } from "../params/index.js";
import { DESTRUCTIVE, PER_PHOTO, WRITE, uuid, uuids } from "./defs-develop.js";
import { swatch } from "./defs-masks.js";
import { TIMED, box, type ToolDef } from "./defs-shared.js";
import { setHdr, type SetHdrArgs } from "./tools-hdr.js";
import { editPointColors, setLensBlur, setReflectionRemoval, type EditPointColorsArgs, type SetLensBlurArgs, type SetReflectionRemovalArgs } from "./tools-develop-panels.js";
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

export const STATUS =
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
      `Each photo gives \`reflection_removal\` before and after, as the Develop panel shows it; where it is off, without an amount or quality. ${STATUS} ${PER_PHOTO} Needs Lightroom Classic 14.5 or later. ` +
      "`applied` says that Lightroom stored the setting, not that a reflection is gone: on one window photo in Lightroom 16.1 the user saw no difference. So look at a preview from before this call and one from after it, at the reflection itself, and tell the user plainly when it looks the same. " +
      `${TIMED}`,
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
];
