// The MCP definitions of the mask tools (tools-session.ts; the work is session\masks.ts, GitHub issue
// #59, engine 0.16.0). The local sliders are params\mask-table.ts LOCAL_PARAMS, in the Masking panel's
// units [handle: docs\reports\phase6\masks-capture\capture2-calibration.json `fields`]. An inverted radial
// reads back MaskInverted true, Flipped false [handle: docs\reports\phase8\S10\census\s10__DSC0103.NEF__Copy 1.json
// "AVG vignette"; issue #79]. Inverting another kind and a luminance entry made by the engine are [unverified]
// in Lightroom until Jim's mask tools check (it creates a luminance range; it does not invert). Parts of a mask
// (issue #131): only the forms params\mask-combine.ts VERIFIED_FORMS lists are written, and the tool text names
// them from that list; how a form renders is checked by `npm run masks:combine` (docs\reports\phase8.5\mask-combine.md).
// Every point and box is in the preview's frame (FRAME, issue #179), mapped to the uncropped photo by
// params\crop-frame.ts; where Lightroom puts it on a cropped, angled or turned photo is [unverified] until
// `npm run masks:crop` (docs\reports\phase9\issue179.md).

import { z } from "zod";
import { AI_KINDS, AMOUNT_RANGE, BRUSH_LIMITS, BRUSH_RADIUS, CURVE_CHANNELS, CURVE_LIMITS, LOCAL_PARAMS, MODE_NAMES, REFUSED_KINDS, VERIFIED_FORMS } from "../params/index.js";
import { AI_PART_PLUGIN, CONTROLLER_PLUGIN, DEFAULT_AMOUNTS, MASKS_PLUGIN, MAX_AMOUNTS } from "../session/index.js";
import { grading } from "./defs-mask-grading.js";
import { FRAME, openSessionId, target, type ToolDef } from "./defs-shared.js";

const unit = z.number().min(0).max(1);
const point = z.object({ x: unit, y: unit });
const geometry = z
  .object({
    zero: point.optional().describe("linear: where the effect fades to nothing"),
    full: point.optional().describe("linear: where the effect is full"),
    left: unit.optional(),
    top: unit.optional(),
    right: unit.optional(),
    bottom: unit.optional(),
    feather: z.number().min(0).max(100).optional().describe("radial: feather 0-100 (new radial: 50)"),
    lum_range: z.array(unit).length(4).optional().describe("luminance: [a, b, c, d] in 0-1, each at least the one before: luminance a..d is masked, fully from b to c (at least 0.01 wide)"),
    depth_range: z.array(unit).length(4).optional().describe("depth_range: as lum_range, in distances, 0 the nearest; only on photos that carry their own depth, as phone portraits do; on others DEPTH_MAP_MISSING, the masks are put back, the pass is not used, and the message names masks to use instead"),
    color_amount: z.number().gt(0).max(1).optional().describe("color_range: how far the selection reaches from the sampled colour (Lightroom's Refine), above 0 to 1, default 0.5 (with copy_sample_from: the source's)"),
    sample: z
      .object({ l: unit, a: unit, b: unit })
      .optional()
      .describe("color_range: the colour as Lightroom stores it, l (lightness), a (green to red), b (blue to yellow), each 0-1, written verbatim; take it from lr_list_masks `geometry.sample` of a colour range made in Lightroom"),
    strokes: z
      .array(
        z.object({
          points: z.array(point).min(1).max(BRUSH_LIMITS.points).describe("the stroke's path; the engine fills in dabs between the points"),
          radius: z.number().min(0.001).max(1).optional().describe(`the brush's radius as a fraction of the whole photo's long edge (before any crop), default ${BRUSH_RADIUS}`),
          flow: z.number().min(0.01).max(1).optional().describe("0.01-1, default 1"),
          feather: z.number().min(0).max(100).optional().describe("0 hard to 100 soft (default 100), as the Brush panel's Feather"),
          density: unit.optional().describe("0-1, default 1; 0 erases"),
          erase: z.boolean().optional().describe("true: this stroke takes paint away where it goes (an erase stroke, density 0)"),
        }),
      )
      .min(1)
      .max(BRUSH_LIMITS.strokes)
      .optional()
      .describe(`brush: 1-${BRUSH_LIMITS.strokes} strokes painted with the mask's sliders; on lr_edit_mask of a brush, added after its strokes (erase strokes take paint away). Look at the result`),
  })
  .describe(
    `In ${FRAME}, as lr_get_preview \`region\` and lr_set_regions are; the engine maps it through the photo's crop (its angle included). ` +
      "linear: zero and full points; radial: the ellipse's box left, top, right, bottom (the ellipse is square to the preview); luminance: lum_range (tones, not a place); " +
        "depth_range: depth_range; color_range: sample and color_amount; brush: strokes. AI kinds take none.",
  );
const sliders = z
  .record(z.string(), z.number())
  .describe(`local slider -> the value to SET (not a change), in the Masking panel's units: ${[...LOCAL_PARAMS].map(([k, p]) => `${k} ${p.min}..${p.max}${p.since ? ` (Lightroom Classic ${p.since} or later)` : ""}`).join(", ")}`);
const amount = z
  .number()
  .min(AMOUNT_RANGE.min)
  .max(AMOUNT_RANGE.max)
  .describe(`the mask's Amount slider in %, ${AMOUNT_RANGE.min}-${AMOUNT_RANGE.max}, 100 = its sliders as they stand: fades or strengthens the whole mask at once and leaves its sliders alone. To choose one by eye: lr_balance_mask`);
// Issue #217 rows 3 and 4 (params\mask-controller.ts, session\mask-controller.ts): curves and Point Color go through
// LrDevelopController on the photo open in Develop; main and red curves and an added swatch seen in LrC 15.6 [handle: docs\reports\phase11\MASK-CONTROLLER.md].
const DEVELOP_NOTE = "Goes through Lightroom's Develop module: the session's photo must be selected and open in Develop (NOT_IN_DEVELOP otherwise: ask the user to press D in Lightroom). Look at the result.";
const edges = z.array(unit).length(4).describe("[a, b, c, d] in 0-1, each at least the one before: fully selected from b to c, fading to nothing at a and d");
const shift = z.number().min(-1).max(1);
export const swatch = z
  .object({
    src_hue: z.number().min(0).max(6).optional().describe("the source colour's hue, 0-6 (6 = all the way round)"),
    src_sat: unit.optional(),
    src_lum: unit.optional(),
    hue_shift: shift.optional(),
    sat_scale: shift.optional(),
    lum_scale: shift.optional(),
    range_amount: unit.optional().describe("how far the selection reaches around the source (new: 0.5)"),
    hue_range: edges.optional(),
    sat_range: edges.optional(),
    lum_range: edges.optional(),
  })
  .describe("add: src_hue, src_sat and src_lum are needed, the rest take Lightroom's defaults; update: only the fields to change");
const pointColors = z
  .object({
    action: z.enum(["add", "update", "delete", "clear"]),
    index: z.number().int().min(1).max(8).optional().describe("update, delete: the swatch, 1 = the first in lr_list_masks `point_colors`"),
    swatch: swatch.optional(),
  })
  .describe(
    "one change to the mask's Point Color swatches (up to 8): add, update or delete one, or clear them all. lr_list_masks shows them as `point_colors`. " +
      `${DEVELOP_NOTE} The result's controller.point_colors is what Lightroom then holds`,
  );
const level = z.number().int().min(0).max(CURVE_LIMITS.top);
const curvePoints = z
  .array(z.array(level).length(2))
  .min(CURVE_LIMITS.pairs[0])
  .max(CURVE_LIMITS.pairs[1])
  .describe(`[input, output] points, ${CURVE_LIMITS.pairs[0]}-${CURVE_LIMITS.pairs[1]}, whole numbers 0-${CURVE_LIMITS.top}, inputs rising from 0 to ${CURVE_LIMITS.top}; [[0, 0], [255, 255]] is flat`);
const curves = z
  .object({ main: curvePoints.optional(), red: curvePoints.optional(), green: curvePoints.optional(), blue: curvePoints.optional() })
  .describe(
    `the mask's own tone curve (the Masking panel's Curve), each channel given SET to these points (the others keep theirs): ${CURVE_CHANNELS.join(", ")}. A midtone lift: main [[0, 0], [128, 150], [255, 255]]. ` +
      `${DEVELOP_NOTE} lr_list_masks live_mask_id reads the current curves; the result's controller.curves is what Lightroom then holds`,
  );
const passFields = {
  session_id: openSessionId,
  target: target.describe('Variants mode: masks go on the pick only (after lr_select_variant). Converge mode: "master" or left out'),
  rationale: z.string().min(1).max(500).describe("one line: what you saw and why this mask change"),
  return_image: z
    .enum(["after", "before_after", "change_map", "none"])
    .optional()
    .describe(
      '"after" (default), "before_after", "none", or "change_map": the photo in grey with red where this pass changed the picture, beside the result, for every kind of mask and with no extra render. ' +
        "Use it when the effect is too soft to place by eye. It shows what this pass changed, not the mask: a moved mask marks its old and new place, and the faint outer part of a feather stays grey. " +
        "`change_map` in the result has the changed share of the picture and its box; shown false says why there is no map (undone, too small to show)",
    ),
};
const name = z.string().min(1).max(60);
const maskId = z.string().min(1).describe("the mask's id from lr_list_masks or a mask tool's result (`masks[].id`)");

const AI_NAMES = Object.keys(AI_KINDS);
// color_range, depth_range and brush are described from engine 1.1.0 (#191) but were left out of this list, so the
// schema refused them before the engine saw them (found for issue #210) [handle: engine\tests\mcp-mask-defs.test.ts].
const KINDS = ["linear", "radial", "luminance", "color_range", "depth_range", "brush", ...AI_NAMES, ...Object.keys(REFUSED_KINDS)] as [string, ...string[]];
const group = (prefix: string): string => AI_NAMES.filter((k) => k.startsWith(prefix)).join(", ");

// One person's mask on a photo of several people (issue #210) [upstream claim: Automaat CLAUDE.md, AiMaskParts.lua refuseSinglePerson].
const PERSON_NOTE =
  "person_*: on a photo of two or more people Lightroom may mask the first person whichever person the point names (another project found " +
  "Lightroom ignores the person in a written mask; [upstream claim], not yet checked here): look at the result, and if the wrong person changed, " +
  "tell the user and take the mask out (lr_delete_mask).";
// The colour range's sample (issue #210): Lightroom's l, a, b, not sRGB [upstream claim: Automaat PR #339]; copy and
// explicit sample [upstream claim: Automaat PR #341]; params\mask-range.ts has the handles. The menu path, Tools >
// Create New Mask > Color Range [upstream claim: Automaat PR #339, create_range_mask's description].
const COLOR_NOTE =
  "color_range selects the colours near one sample. Lightroom stores the sample as its own l, a, b (lightness, green to red, blue to yellow, 0-1), " +
  "ranked against this photo's pixels, not as RGB, and the selection follows those numbers, not the pin. Give the sample one of two ways: " +
  "copy_sample_from takes the stored sample, amount and pin of a colour range made in Lightroom (lr_list_masks shows its geometry.sample; if there is none, " +
  "ask the user to make one: Tools > Create New Mask > Color Range in Develop, click the colour); geometry.sample writes l, a, b verbatim. With neither, " +
  "the mask is refused (INVALID_ARGUMENTS, nothing written): the preview's colour at point did not select the colour asked for in a Lightroom check. A sample copied " +
  "from another photo selects what ranks like it there, the same colours only on the same pixels (a virtual copy). ";

const listArgs = z.object({
  session_id: openSessionId,
  target: target.describe('Variants mode: which photo ("master", "A", …); default the photo the last call worked on'),
  live_mask_id: z.string().min(1).optional().describe(`a mask's id: also read its local curves, Point Color swatches and color grading as Lightroom's Develop module holds them (\`live\`). ${DEVELOP_NOTE}`),
});
const createArgs = z.object({
  ...passFields,
  kind: z
    .enum(KINDS)
    .describe(
      "linear, radial, luminance, depth_range, brush (geometry); color_range (point; copy_sample_from or geometry.sample; color_amount). Found by Lightroom's AI: subject, sky, background; landscape, one category per mask: " +
        `${group("landscape_")}; every person in the photo, one part per mask: ${group("people_")}; one person, with point on them: ` +
        `${group("person_")}. people, landscape (name the part or category) and objects are refused, with the reason`,
    ),
  name: name
    .optional()
    .describe('the name the Masks panel shows (default "AVG <kind>"); a suggested style is "N. Subject - Purpose", for example "4. Lone Juniper - Foliage Separation"; any clear name works'),
  geometry: geometry.optional(),
  point: point
    .optional()
    .describe(`${group("person_")}: a point on that person (on the face, for face skin); color_range: where the mask's pin goes (with copy_sample_from, default the source's pin); in ${FRAME}. ${PERSON_NOTE}`),
  sliders: sliders.optional(),
  amount: amount.optional(),
  grading: grading.optional(),
  copy_sample_from: z
    .object({
      mask_id: maskId.describe("the mask holding a colour range, typically one the user clicked in Lightroom (Tools > Create New Mask > Color Range in Develop)"),
      part: z.number().int().min(1).optional().describe("in a mask of several parts, which part is the colour range (1 = the first, as lr_list_masks `parts`)"),
      target: target.describe("Variants mode: the photo to copy from; default the photo this mask goes on"),
    })
    .optional()
    .describe(`color_range: take Lightroom's stored sample (l, a, b), its amount and its pin from that colour range instead of geometry.sample. ${COLOR_NOTE}`),
});
const editArgs = z.object({
  ...passFields,
  mask_id: maskId,
  name: name.optional().describe('rename (a rename alone uses no pass); the same suggested style, "N. Subject - Purpose"'),
  active: z.boolean().optional().describe("false hides the mask (its effect is off), true shows it; with part, only that part"),
  inverted: z.boolean().optional().describe("true inverts the mask (a radial's inversion checked in Lightroom; other kinds not yet: look at the preview)"),
  geometry: geometry.optional(),
  sliders: sliders.optional(),
  amount: amount.optional(),
  combine: z
    .object({ mode: z.enum(MODE_NAMES), kind: z.enum(KINDS).optional(), geometry: geometry.optional() })
    .optional()
    .describe("without part: add a part of kind (with its geometry; AI kinds take none) to the mask in mode add, subtract or intersect. With part: that part's new mode (mode only)"),
  part: z.number().int().min(1).optional().describe("edit one part of the mask (1 = the first, in the order of lr_list_masks `parts`): with exactly one of geometry (reshape), inverted, active (hide or show the part), combine (its mode) or remove_part"),
  remove_part: z.literal(true).optional().describe("with part (2 or more): remove that part from the mask"),
  // Issue #217 row 2 (params\mask-copy.ts); in Lightroom [unverified] until `npm run masks:parity`.
  copy: z
    .literal(true)
    .optional()
    .describe(
      "with inverted: true, keep the mask and add an inverted copy of it (\"everything but the subject\"), with its sliders, `name` (default \"<name> inverted\") and `sliders` " +
        "set on the copy; one-part masks only, not one person's mask (person_*). An AI copy is computed by Lightroom afresh, as an AI part is (when it finds nothing, the copy is taken out). The result's mask is the copy",
    ),
  point_colors: pointColors.optional(),
  curves: curves.optional(),
  grading: grading.optional(),
});
const balanceArgs = z.object({
  session_id: openSessionId,
  target: target.describe('Variants mode: the pick only (after lr_select_variant). Converge mode: "master" or left out'),
  mask_id: maskId,
  amounts: z.array(z.number().min(AMOUNT_RANGE.min).max(AMOUNT_RANGE.max)).min(1).max(MAX_AMOUNTS).optional().describe(`the Amounts to show, in %, up to ${MAX_AMOUNTS}; default ${DEFAULT_AMOUNTS.join(", ")}`),
});
const deleteArgs = z.object({ ...passFields, mask_id: maskId });

// An undone pass still counts: masks.ts sets t.passes = n after applyPlan, undo or not [handle:
// engine\src\session\masks.ts maskPass `t.passes = n`]; a preserved region's drift undoes it too (masks.ts
// applyPlan `regionDrift` and the undo after it). Regions are measured on every mask pass's render
// (session\io.ts:128-141; masks.ts applyPlan `render` returns them,
// metrics\compute.ts:78, :269-271). An AI mask's point: the engine writes 0.5/0.5 (params\mask-ops.ts:156)
// and Lightroom moved it to 0.767134/0.656632 on mask 524781EC [handle: logs\20261010-72a50c.json:1904-1909,
// gitignored, read 2026-10-11; issue #129]; that it says nothing of the mask's extent is [inference].
// converged_by_metrics is session\plan.ts convergedByRegions, never an end reason (masks.ts maskPass `convergedByRegions`; issue
// #130 item 4) [handle: tests\session-masks-converge.test.ts]; a mask that overlaps no region reads as
// converged [inference]. A rename alone goes through session\masks.ts renameMask (engine 0.35.0, hands-on batch 1): no pass, no
// render; a name does not change pixels [inference].
const PASS_NOTE =
  "Each mask change is ONE pass of the session (it counts against max_passes, so raise max_passes at lr_begin_session when masks " +
  "are planned; it may follow convergence, and approve_each_pass mode gates it like lr_step). A rename alone (lr_edit_mask " +
  "with only mask_id and name) is not a pass: one History step, no render, and it works at the pass cap. A mask change writes the photo's whole mask " +
  "table as one History step \"AVG <id> pass n/N mask <op>\", reads it back, renders and measures, and is undone (\"… clip revert\" / " +
  "\"… region revert\"; the pass still counts) when clipping goes over a limit the photo was within, or a preserved region " +
  "drifts; global sliders are never moved for a mask. To measure a local edit, name its area with lr_set_regions first: every " +
  "mask pass returns its metrics in `metrics.regions[]` and `delta_metrics.regions[]`. converged_by_metrics: every region's " +
  "change is under the convergence thresholds (mean luma < 1/255, clipping < 0.1 point); false without regions or when the pass " +
  "was undone; a signal only, the session goes on. An AI mask's geometry.point is Lightroom's reference point " +
  "(Lightroom may move it while it computes), not where the mask reaches. If the masks changed in " +
  "Lightroom meanwhile: MASKS_CHANGED, nothing written. The other masks on the photo, the user's own included, are written back " +
  "unchanged and checked on read-back. Editing a mask the tools cannot write back safely (several parts in a form not listed " +
  "under lr_edit_mask, a blend mode on its first part, a kind not listed here) is refused: MASKS_UNCAPTURED_KIND, nothing " +
  "written; deleting it is allowed. A mirrored photo refuses geometry and points (CROP_FRAME_UNSUPPORTED); " +
  "`warnings` flags a mask 90 % or more outside the preview. " +
  "Returns the mask, every mask of the photo (`masks`, with fresh ids), " +
  `metrics, delta_metrics and the image. Needs plugin ${MASKS_PLUGIN}. color_range, depth_range: not reshaped; brush: strokes added; none as parts. ` +
  "Not offered: Select Objects, mask pixels, mask presets.";

export const MASK_DEFS: ToolDef[] = [
  {
    name: "lr_list_masks",
    groups: ["masks"],
    title: "List the photo's masks",
    description:
      "List the masks on the session's photo: id, name, kind (lr_create_mask's kinds; \"ai\", \"range\" or \"other\" for a kind Lightroom made that the tools do not know; \"mixed\" for components of several kinds), " +
      "on/off, inverted, components, the local sliders not at 0 (Masking panel units), geometry, and for AI masks whether they have computed. " +
      `Geometry, points and people's boxes are in ${FRAME}, as lr_create_mask takes them; a mask drawn past the crop in Lightroom reads outside 0-1. ` +
      "A colour range's geometry has `sample` (Lightroom's stored l, a, b, for lr_create_mask geometry.sample or copy_sample_from) and color_amount; a depth range's, depth_range. " +
      "On a mirrored photo geometry reads { unavailable: <why> } (a colour range's sample still shows). " +
      "`point_colors`: the mask's Point Color swatches as the mask table stores them (their order there is [unverified]; `live_mask_id` reads one mask's swatches, curves and color grading from Lightroom itself). " +
      "A mask of several parts also lists `parts`, in order (lr_edit_mask `part` 1 is the first): each part's kind, mode (add, subtract, intersect; \"other\" for none of them), inverted, geometry, and `active` false on a part hidden by itself (a one-part mask then lists `parts` too). " +
      "Also lists the local sliders and their ranges. Does not use a pass and writes nothing.",
    schema: listArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.listMasks(args as z.infer<typeof listArgs>),
  },
  {
    name: "lr_create_mask",
    groups: ["masks"],
    title: "Create a mask",
    description:
      "Create one mask on the session's photo, with its local sliders set in the same pass (what each kind takes: `kind`). " +
      "Lightroom finds and computes the AI kinds (the call waits up to 5 minutes; the Deck's Abort ends the wait: SESSION_ENDED). " +
      "If the photo has none of that kind, MASK_NOTHING_FOUND: " +
      "the mask is taken out again and the pass is not used. If Lightroom stays busy or shows a dialog, the HUD tells the user to click OK in it. " +
      "If the mask then computes the pass goes on; if Lightroom reports the update failed or dropped it, the engine puts the photo back as it was before the session and ENDS " +
      "the session (LIGHTROOM_DIALOG). No result in 5 minutes, or Lightroom not answering, is LIGHTROOM_STUCK: Lightroom's AI mask is still computing, " +
      "nothing is written to the photo, and the session stays open and refuses writes, renders and reverts (AI_UPDATE_PENDING) until Lightroom's " +
      "result shows. Lightroom does not notify you: when the user says to go on, your next call (lr_step, lr_end_session or a linear or radial mask; not the same AI mask again) picks it up. Tell the user to wait, or to press Abort in the Deck (lr_help, 9, says what it does). " +
      "For the rest of the session prefer linear or radial masks to AI masks. If Lightroom reports the update over with no result, AI_MASK_FAILED: " +
      "the user should save their work and restart Lightroom; start a " +
      "new session only if they ask. If the update fails with a Lightroom or plugin error, subject, sky and background are made by " +
      "Lightroom's Develop module instead (Lightroom then switches to Develop; `ai.route` \"dc\", `switched_to_develop`); people and " +
      "landscape kinds have no such fallback. If nothing works, FEATURE_UNAVAILABLE (details.routes_tried): the masks are as before and " +
      "the pass is not used. One person's kinds (person_*) take the person whose box holds the point: `ai.people` lists every person's " +
      "box Lightroom found (in geometry's frame) and `ai.instance` the one chosen (lr_list_masks shows both); " +
      "no person at the point: MASK_NOTHING_FOUND with the boxes. person_* and color_range: read point and copy_sample_from ([unverified]). " +
      "With a lens correction on, a photo's first brush, oval or gradient measures it with test dabs for about 2 s (\"lens check\" in History), so that masks land where you ask. " +
      PASS_NOTE,
    schema: createArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: (tools, args) => tools.createMask(args as z.infer<typeof createArgs>),
  },
  {
    name: "lr_edit_mask",
    groups: ["masks"],
    title: "Edit a mask",
    // Sliders merge into the stored ones [handle: engine\src\params\mask-ops.ts:236, Object.assign].
    description:
      "Change one mask by its id: set local sliders (absolute values in panel units; sliders not given keep their values), its geometry (linear, radial, luminance; a brush: strokes added), its tone curves, color grading or Point Color swatches, invert it (or add an inverted copy), rename it, " +
      "or hide/show it (`active`). MASK_NOT_FOUND: call lr_list_masks for the current ids. " +
      "Parts: `combine` adds a part (kind, geometry) in mode add, subtract or intersect; `part` names one part to reshape (geometry), invert, hide or show (active), set to a mode (combine.mode) " +
      "or remove (remove_part); a mask of several parts is inverted or reshaped only part by part. Only these forms, which were checked in Lightroom, are written: " +
      `${[...VERIFIED_FORMS].map((f) => `"${f}"`).join(", ")} (a mask's parts in order, each after the first with its mode; a part edit as "<form>: <edit>"; sky stands for every AI kind, though only sky was checked); hiding a part needs no form of its own. ` +
      "Any other form (other kinds or orders of parts, three parts, other part edits) is refused: MASK_OP_NOT_CAPTURED names the form, nothing is written and the pass is not used. " +
      `An AI part needs plugin ${AI_PART_PLUGIN} and is computed by Lightroom as an AI mask is (the same waits and errors); when Lightroom finds nothing, the mask is put back as it was. ` +
      `curves and point_colors (plugin ${CONTROLLER_PLUGIN}) and grading (the plugin that comes with this engine; an older one is refused) go in a call of their own (mask_id and them only) through Lightroom's Develop module, on the photo open there, each value read back; ` +
      "Lightroom names their History steps itself (history_names is empty), and an undo writes back the values from before. " +
      PASS_NOTE,
    schema: editArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: (tools, args) => tools.editMask(args as z.infer<typeof editArgs>),
  },
  {
    name: "lr_balance_mask",
    groups: ["masks"],
    title: "One mask at several strengths, on one sheet",
    description:
      "Show the photo with one mask at two to six Amounts on one labelled sheet, the current one always included, so the strength can be picked by eye; then the photo is put back as it was. " +
      "Then set the pick with lr_edit_mask `amount`. Uses no pass. Each Amount other than the current one is written, rendered (about 3.5 s each) and measured: `amounts[]` has its metrics, and `over_limit` when it would go over a clipping limit or move a preserved region, so that lr_edit_mask would undo it. " +
      "History shows \"AVG <id> mask balance <n> %\" steps and \"mask balance revert\". The other masks stay as they are. A hidden mask is refused: show it first. If the masks change in Lightroom meanwhile: MASKS_CHANGED, and the change made there is left alone.",
    schema: balanceArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: (tools, args) => tools.balanceMask(args as z.infer<typeof balanceArgs>),
  },
  {
    name: "lr_delete_mask",
    groups: ["masks"],
    title: "Delete a mask",
    description: "Delete one mask by its id (the table is written without it; History and the session's revert bring it back). " + PASS_NOTE,
    schema: deleteArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    run: (tools, args) => tools.deleteMask(args as z.infer<typeof deleteArgs>),
  },
];
