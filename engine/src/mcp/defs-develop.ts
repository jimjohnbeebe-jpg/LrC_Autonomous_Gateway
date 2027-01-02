// The MCP definitions of the Develop parity tools (issue #214; tools-develop.ts, tools-snapshots.ts): lr_apply_auto,
// lr_reset, lr_set_process_version, lr_list_snapshots, lr_create_snapshot, lr_apply_snapshot, lr_delete_snapshot and
// lr_create_virtual_copies; lr_set_develop_settings, lr_undo_last_step and lr_remove_photos (decisions D1-D3 of epic
// #207; tools-remove.ts). Upstream's names, for users of both: apply_auto_adjustments, reset_develop_adjustments,
// set_process_version, list/create/apply/delete_develop_snapshot, create_virtual_copies, set_develop_settings,
// undo_last_step, remove_photos_from_catalog [upstream claim: Automaat/
// lightroom-mcp 1040453, server\src\tool-contracts.ts].

import { z } from "zod";
import { deleteEmptyMasks, redoLastStep, undoLastStep, updateAiSettings } from "./tools-develop.js";
import { setDevelop } from "./tools-develop-review.js";
import { getDevelopRange } from "./tools-develop-range.js";
import { UPRIGHT_LIMITS } from "../params/index.js";
import { FRAME, TIMED, type ToolDef } from "./defs-shared.js";
import { removePhotos } from "./tools-remove.js";
import { setUprightGuides } from "./tools-upright.js";
import { MAX_SUGGEST } from "./tools-upright-suggest.js";

const distinct = (list: readonly unknown[]): boolean => new Set(list).size === list.length;
export const uuids = (max: number) =>
  z
    .array(z.string().min(1))
    .min(1)
    .max(max)
    .refine(distinct, "uuids must differ")
    .describe(`the photos' uuids, 1-${max} (from lr_search_photos, lr_get_selected_photos or lr_get_active_photo_context)`);
export const uuid = z.string().min(1).describe("the photo's uuid (from lr_search_photos, lr_get_selected_photos or lr_get_active_photo_context)");
const confirm = z.literal(true).describe("must be true: the user agreed to this change");
const snapshotId = z.string().min(1).describe("the snapshot's id, from lr_list_snapshots");

const autoArgs = z
  .object({
    uuids: uuids(100),
    tone: z.boolean().optional().describe("Lightroom's Auto Tone (Basic panel Auto): exposure, contrast, highlights, shadows, whites, blacks, and more"),
    white_balance: z.boolean().optional().describe("Lightroom's Auto white balance"),
  })
  .refine((a) => a.tone === true || a.white_balance === true, "set tone or white_balance (or both) to true");
const resetArgs = z.object({ uuids: uuids(100), confirm });
const emptyMasksArgs = z.object({ uuids: uuids(100) });
const versionArgs = z.object({
  uuids: uuids(100),
  version: z.number().int().min(1).max(6).describe("Lightroom's process Version 1-6 (Settings > Process); 6 is the current one, and this engine edits photos at 6 and 5"),
  confirm,
});
const listArgs = z.object({ uuid });
const createArgs = z.object({ uuid, name: z.string().trim().min(1).max(200).describe('the snapshot\'s name; "AVG " is put in front unless it starts with it') });
const snapshotArgs = z.object({ uuid, snapshot_id: snapshotId, confirm });
export const sdkSettings = z
  .record(z.string().min(1), z.union([z.number(), z.boolean(), z.array(z.number())]))
  .refine((s) => Object.keys(s).length > 0, "settings must name at least one key")
  .describe('Lightroom SDK key -> the value to set, absolute (e.g. {"Exposure2012": 0.5, "LensManualDistortionAmount": 10}); a point curve as [x0, y0, x1, y1, ...]');
const sdkSettingsArgs = z
  .object({
    uuids: uuids(100).optional(),
    settings: sdkSettings.optional(),
    items: z
      .array(z.object({ uuid, settings: sdkSettings }))
      .min(1)
      .max(100)
      .refine((list) => distinct(list.map((i) => i.uuid)), "the items' uuids must differ")
      .optional()
      .describe("instead of uuids and settings: each photo with its own settings, 1-100"),
    dry_run: z.boolean().optional().describe("true: write nothing, return what would change and a proposal_id"),
    proposal_id: z.string().min(1).optional().describe("from a dry_run: write exactly that proposal; give only this and confirm: true"),
    confirm: z.boolean().optional().describe("with proposal_id, must be true: the user saw the dry run's changes and agreed"),
  })
  .refine((a) => a.proposal_id !== undefined || (a.items !== undefined ? a.uuids === undefined && a.settings === undefined : a.uuids !== undefined && a.settings !== undefined), "give uuids and settings, or items, or a proposal_id")
  .refine((a) => a.proposal_id === undefined || (a.uuids === undefined && a.settings === undefined && a.items === undefined && a.dry_run !== true), "a proposal_id takes no uuids, settings, items or dry_run: it is written as shown")
  .refine((a) => a.proposal_id === undefined || a.confirm === true, "proposal_id needs confirm: true, once the user agreed to the changes shown");
const redoArgs = z.object({ confirm: z.literal(true).describe("must be true: the user agreed to redo the step Lightroom undid last") });
const undoArgs = z.object({ confirm: z.literal(true).describe("must be true: the user agreed to undo whatever Lightroom's last step is") });
const rangeArgs = z.object({
  uuid: z.string().min(1).optional().describe("the photo's uuid; omitted, the selected photo"),
  params: z.array(z.string().min(1)).min(1).refine(distinct, "params must differ").optional().describe("slider names as lr_step takes them (exposure, temperature, hsl.orange.sat); omitted, every numeric one"),
});
const updateAiArgs = z.object({ uuids: uuids(100) });
const removeArgs = z.object({ uuids: uuids(100), confirm: z.literal(true).describe("must be true: the user agreed to remove these photos from the catalog") });
const copiesArgs = z.object({
  uuids: uuids(25),
  copy_name: z.string().trim().min(1).max(200).optional().describe("the name of each new copy (Lightroom's Copy Name); omitted, Lightroom names it"),
});

const unit = z.number().min(0).max(1);
type Line = { x1: number; y1: number; x2: number; y2: number };
const sameLine = (g: Line, h: Line): boolean => {
  const is = (x1: number, y1: number, x2: number, y2: number): boolean => g.x1 === x1 && g.y1 === y1 && g.x2 === x2 && g.y2 === y2;
  return is(h.x1, h.y1, h.x2, h.y2) || is(h.x2, h.y2, h.x1, h.y1);
};
const guides = z
    .array(
      z
        .object({ x1: unit, y1: unit, x2: unit, y2: unit })
        .refine((g) => Math.hypot(g.x2 - g.x1, g.y2 - g.y1) >= UPRIGHT_LIMITS.length, `a guide must be at least ${UPRIGHT_LIMITS.length} long: draw it along a longer stretch of the edge`),
    )
    .min(UPRIGHT_LIMITS.min)
    .max(UPRIGHT_LIMITS.max)
    .refine((all) => all.every((g, i) => !all.slice(0, i).some((h) => sameLine(g, h))), "two guides are the same line: give each a different edge")
    .describe(`${UPRIGHT_LIMITS.min}-${UPRIGHT_LIMITS.max} lines, each from (x1, y1) to (x2, y2) in ${FRAME}, along an edge that should be exactly vertical or horizontal; long lines, far apart, work best`);
const guidesArgs = z
  .object({
    uuid: uuid.optional(),
    guides: guides.optional(),
    items: z.array(z.object({ uuid, guides })).min(1).max(MAX_SUGGEST).refine((all) => distinct(all.map((i) => i.uuid)), "uuids must differ").optional().describe("several photos, each with its own guides, in place of uuid and guides"),
    uuids: uuids(MAX_SUGGEST).optional(),
    suggest: z.literal(true).optional().describe("with uuids: find each photo's leaning verticals and return them as `items` (or lines to pick two from), drawn on the photos; writes nothing"),
  })
  .refine((a) => [a.uuid !== undefined && a.guides !== undefined, a.items !== undefined, a.uuids !== undefined && a.suggest === true].filter(Boolean).length === 1 && (a.uuid === undefined) === (a.guides === undefined) && (a.uuids === undefined) === (a.suggest === undefined), "give uuid and guides, or items, or uuids with suggest: true");
const VIEW_BACK = "Lightroom's module, folder or collection and selection are put back after the last one, and `selection_restored` false means they were not: tell the user. ";
const PHOTO_RESULT =
  "Each photo's result names what `changed` (by setting name; by Lightroom's own key names, `names: \"sdk\"`, when the photo's process version is " +
  "older than this engine reads), with the `snapshot` taken just before, which puts it back; `undo` says how. Not while a session is open, and a " +
  "photo a stopped session left open is refused.";
export const PER_PHOTO = `Each photo is made the active one in Develop in turn; ${VIEW_BACK}${PHOTO_RESULT}`;
export const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
export const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

export const DEVELOP_DEFS: ToolDef[] = [
  {
    name: "lr_apply_auto",
    groups: ["develop"],
    title: "Apply Lightroom's Auto",
    description:
      "Apply Lightroom's own Auto Tone and/or Auto white balance to photos named by uuid, as its Basic panel buttons do. Each photo's `status`: " +
      `applied, unchanged (Auto gave the settings it had) or failed (\`reason\`). Use it as a baseline to compare against. ${PER_PHOTO} ${TIMED}`,
    schema: autoArgs,
    annotations: WRITE,
    run: (tools, args) => tools.applyAuto(args as z.infer<typeof autoArgs>),
  },
  // "also clears the crop and the masks" [upstream claim: tool-contracts.ts reset_develop_adjustments, PR #410]; [unverified] until develop:check.
  {
    name: "lr_reset",
    groups: ["develop"],
    title: "Reset Develop settings",
    description:
      "Lightroom's Reset on photos named by uuid: every Develop setting back to Lightroom's default, which also clears the crop and the masks. " +
      `Ask the user first and pass confirm: true. Each photo's \`status\`: reset; unchanged (nothing changed, as on a photo already at its defaults); or failed (\`reason\`). \`kept\` names what is still as before: tell the user. ${PER_PHOTO} ${TIMED}`,
    schema: resetArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.resetDevelop(args as z.infer<typeof resetArgs>),
  },
  // "masks with no component tools" [upstream claim: Automaat/lightroom-mcp 1040453, server\src\tool-contracts.ts
  // delete_empty_masks]; what Lightroom deletes is [unverified]: no current check makes an empty mask (docs\reports\phase11\MASK-PARITY.md).
  {
    name: "lr_delete_empty_masks",
    groups: ["masks"],
    title: "Delete empty masks",
    description:
      "Lightroom's own clean-up of empty masks (masks left with no part, such as after every part was removed) on photos named by uuid " +
      "(Lightroom Classic 14 or later, else FEATURE_UNAVAILABLE). Lightroom decides what is empty; masks with a part stay. Each photo's `status`: " +
      "deleted (with `masks` before and after and the `snapshot` taken just before) or unchanged (nothing was empty, no snapshot kept). Masks are cleaned " +
      `without opening the photo; an unchanged one is opened in Develop for a moment to delete the snapshot, and the view is put back. Not while a session is open, and a photo a stopped session left open is refused; \`undo\` says how to put a photo back. ${TIMED}`,
    schema: emptyMasksArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(deleteEmptyMasks, args as z.infer<typeof emptyMasksArgs>),
  },
  {
    name: "lr_set_process_version",
    groups: ["develop"],
    title: "Set the process version",
    description:
      "Set the process version (Version 1-6) of photos named by uuid, as Develop's Settings > Process does; updating an old photo to Version 6 lets " +
      "the sessions edit it. A new version can change how the photo looks: ask the user first and pass confirm: true. A lower version on a photo with " +
      "masks is refused (`status` skipped). Each photo's `status`: changed, unchanged, skipped or failed, with `previous` and `actual` " +
      `(Lightroom's "Version N"). ${PER_PHOTO} ${TIMED}`,
    schema: versionArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.setProcessVersion(args as z.infer<typeof versionArgs>),
  },
  {
    name: "lr_list_snapshots",
    groups: ["develop"],
    title: "List a photo's snapshots",
    description:
      "List the Develop snapshots of a photo named by uuid: id and name; `by_avg` true for those LrC-AVG made (\"AVG …\", e.g. a session's " +
      "\"AVG pre-session …\"); `session` names the session that puts the photo back with it (open, or left open by an engine that stopped). Changes nothing.",
    schema: listArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.listSnapshots(args as z.infer<typeof listArgs>),
  },
  {
    name: "lr_create_snapshot",
    groups: ["develop"],
    title: "Create a snapshot",
    description:
      "Save a photo's current Develop settings as a snapshot (Develop, Snapshots panel), named \"AVG <name>\". A name the photo already has is " +
      "refused, nothing changed. Returns its id, for lr_apply_snapshot. Not while a session is open.",
    schema: createArgs,
    annotations: WRITE,
    run: (tools, args) => tools.createSnapshot(args as z.infer<typeof createArgs>),
  },
  {
    name: "lr_apply_snapshot",
    groups: ["develop"],
    title: "Apply a snapshot",
    description:
      "Put a photo's Develop settings back to one of its snapshots (ids from lr_list_snapshots), replacing what it has now: ask the user first and pass " +
      "confirm: true. A snapshot of the settings just before (`snapshot`) is taken first, so this can be undone; `changed` names what moved. " +
      "Lightroom shows the photo in Develop meanwhile, then its module and selection are put back. Not while a session is open.",
    schema: snapshotArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.applySnapshot(args as z.infer<typeof snapshotArgs>),
  },
  {
    name: "lr_delete_snapshot",
    groups: ["develop"],
    title: "Delete a snapshot",
    description:
      "Delete one snapshot of a photo (id from lr_list_snapshots); the photo's settings do not change, but the snapshot cannot be brought back by a " +
      "tool: ask the user first and pass confirm: true. A snapshot a session puts the photo back with is refused (SNAPSHOT_IN_USE). Not while a session is open.",
    schema: snapshotArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.deleteSnapshot(args as z.infer<typeof snapshotArgs>),
  },
  {
    name: "lr_create_virtual_copies",
    groups: ["library", "develop"],
    title: "Create virtual copies",
    description:
      "Make one virtual copy of each photo named by uuid (up to 25), named copy_name or by Lightroom. Each photo's `copy_uuid` is the new copy, " +
      "for the other tools; `status` copied or failed (`reason`). The photo is selected for the copy, then Lightroom's folder or collection and " +
      `selection are put back. With a collection open, Lightroom may put the copies in it too: tell the user when that matters. The masters do not change. Not while a session is open. ${TIMED}`,
    schema: copiesArgs,
    annotations: WRITE,
    run: (tools, args) => tools.createVirtualCopies(args as z.infer<typeof copiesArgs>),
  },
  // Decisions D1-D3 of epic #207 [stated: Jim, 2026-10-28, "Go with recommendations"]; upstream's set_develop_settings,
  // undo_last_step and remove_photos_from_catalog [upstream claim: Automaat/lightroom-mcp 1040453, tool-contracts.ts].
  {
    name: "lr_set_develop_settings",
    groups: ["develop"],
    title: "Set Develop settings by Lightroom key",
    description:
      "Set Develop settings on photos named by uuid by Lightroom's own SDK key names, as absolute values (lr_get_metadata raw: true shows a photo's): the " +
      "same `settings` on all `uuids`, or `items` with each photo's own. For many photos call it first with dry_run: true: it writes nothing and returns each photo's " +
      "`changes` (before and after), the `unchanged` and the `refused` photos and a `proposal_id`. Show the user, and once they agree call again with only " +
      "proposal_id and confirm: true: it writes exactly that, once, within 30 minutes; a photo whose settings changed meanwhile is skipped (status " +
      "changed_since), and in another catalog nothing is written (WRONG_CATALOG). " +
      "Only keys Lightroom reports for the photo's kind (raw or rendered) are taken, case-sensitive. A key the canonical names cover is checked as lr_step " +
      "checks it (type and range; Temperature/Tint also set white balance Custom; a point curve on an HDR photo goes to its HDR key). Other number and " +
      "true/false keys are written as given and listed in `unranged`: no range is known, so the photo is opened in Develop, where Lightroom decides (slow, often 10 s or more a photo); without such a key it is written without being opened (`direct`), as are the crop (left with right, top with bottom), CropAngle, the Transform sliders and PerspectiveUpright 0 or 1 within their ranges. ReshapeAmount (0-100, Lightroom Classic 16; the slider Projection in the Transform panel) bends the whole picture outward and leaves empty corners: look at a preview after it and crop them away (lr_crop in a session). ConvertToGrayscale true makes a photo black and white: a raw photo with a color profile " +
      "gets the profile Adobe Monochrome with it (in `changed`); false is refused under a monochrome profile, since the color profile it had is not known. Text and table keys (profile, " +
      "ProcessVersion, masks) are refused, named with the tool that sets them. Prefer lr_step in a session: this has no per-pass limits or clipping " +
      "guard. Each photo is written as one History step \"AVG set develop settings …\" and read back; `status` set, or not_taken when Lightroom did " +
      `not take a key as written (\`not_taken\`), and the photo was then put back from the snapshot. When a photo was opened, ${VIEW_BACK}${PHOTO_RESULT} ${TIMED}`,
    schema: sdkSettingsArgs,
    annotations: WRITE,
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof sdkSettingsArgs>) => setDevelop(ctx, a), args as z.infer<typeof sdkSettingsArgs>),
  },
  // What Guided does to the sliders, and the lens profile's shift, are upstream's findings [upstream claim: Automaat/lightroom-mcp@c1cda03,
  // tool-contracts.ts set_upright_guides]; turning it off: PerspectiveUpright is a pinned number (tests\upright-guides.test.ts).
  {
    name: "lr_set_upright_guides",
    groups: ["develop"],
    title: "Set Guided Upright guides",
    description:
      "Straighten converging or tilted lines with Lightroom's Guided Upright (Transform panel) from 2-4 guides read off each photo's " +
      "preview (lr_get_preview): one photo with uuid and guides, or up to 20 with items. For many photos start with uuids and suggest: true: it finds leaning verticals, draws them on a sheet and returns items to check and pass on, and where it is not sure (`pick_two`) single lines with letters, of which you pick two of one building. two verticals fix leaning buildings, two horizontals a wall seen at an angle. Look at a new preview " +
      "afterwards. Read the guides from a preview with Transform off: " +
      "with it on, that preview is already warped and the result carries `warnings`, as it does when Lightroom's correction comes out as none. The new guides replace any the photo has, and Lightroom may set the " +
      "Vertical, Horizontal and Rotate sliders to 0. `status`: set; unchanged (it already has these guides); not_taken when Lightroom did not take a setting " +
      "or compute the correction (`not_taken` names it), and the photo was then put back from the snapshot (`reason` says if that failed); or failed. To turn it " +
      `off: lr_set_develop_settings with {"PerspectiveUpright": 0}. ${PER_PHOTO}`,
    schema: guidesArgs,
    annotations: WRITE,
    run: (tools, args) => tools.call(setUprightGuides, args as z.infer<typeof guidesArgs>),
  },
  {
    name: "lr_undo_last_step",
    groups: ["develop", "masks"],
    title: "Undo Lightroom's last step",
    description:
      "Undo exactly one step of Lightroom's own history (Edit > Undo). The history is Lightroom's, shared with the user and other plug-ins: this " +
      "undoes whatever is last, which may not be an LrC-AVG change, and does not say what it was. Ask the user first and pass confirm: true. " +
      "Refused while an edit session is open or one was left open (end it with lr_end_session; to undo a pass, use the session's own revert). " +
      "Right after this engine's lr_set_develop_settings call, it instead puts that photo back from the write's \"AVG pre-set\" snapshot " +
      "(`via`: \"snapshot\") and reads it back: `last_write` says whether that write is undone (`reverted`), and when it is not, which " +
      "settings still differ. If the photo was edited after that write, nothing is undone (`changed_since` names the edits). Returns `undone` and, for Edit > Undo, `can_undo` (whether Lightroom has another step to undo).",
    schema: undoArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(undoLastStep, args as z.infer<typeof undoArgs>),
  },
  {
    name: "lr_redo_last_step",
    groups: ["develop", "masks"],
    title: "Redo the step just undone",
    description:
      "Take back one undo of Lightroom's own history (Edit > Redo), for example when lr_undo_last_step undid the wrong thing. As with the undo, the history is " +
      "shared with the user and other plug-ins. Ask the user first and pass confirm: true. Refused while an edit session is open or one was left open. " +
      "`redone` false: there was nothing to redo, or the last undo put the photo back from a snapshot (`via`: \"snapshot\"), which a redo does not reach; the answer says which. " +
      "`can_redo`: whether Lightroom has another step to redo.",
    schema: redoArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(redoLastStep, args as z.infer<typeof redoArgs>),
  },
  // Issue #309; upstream's get_develop_range and update_ai_settings [upstream claim: Automaat/lightroom-mcp c1cda03, tool-contracts.ts].
  {
    name: "lr_get_develop_range",
    groups: ["develop"],
    title: "Get slider ranges from Lightroom",
    description:
      "Read Lightroom's own minimum, maximum and value of a photo's Develop sliders (selected photo, or `uuid`), beside this engine's ranges: " +
      "`ours` and `differ` mark where they are not the same, `unknown` names sliders Lightroom gave no value for, `not_on_this_photo` those that do nothing on it (B&W sliders on a color photo; HSL, vibrance and saturation on a black and white one). " +
      "Changes nothing; Lightroom shows the photo in Develop meanwhile, then its module and selection are put back. Not while a session is open.",
    schema: rangeArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(getDevelopRange, args as z.infer<typeof rangeArgs>),
  },
  {
    name: "lr_update_ai_settings",
    groups: ["develop", "masks"],
    title: "Update AI masks",
    description:
      "Have Lightroom update the AI settings of photos named by uuid, as Develop's Update AI Settings does (such as after copying settings between photos). " +
      "Each photo gets a snapshot first. `status`: updated (a mask's data changed), unchanged (finished, the masks read as " +
      "before), sent (the update ran and its outcome is not confirmed, `reason`), not_found (a mask found nothing to mask), failed (`reason`) " +
      "or pending (still running when the time ran out: writes to that photo are refused while Lightroom's update runs or a mask has no result; call " +
      "again later). Lightroom may show a dialog: tell the user to click OK. " +
      "On Lightroom Classic 16.0 or later, `ai_edits` lists the photo's AI edits by the names Lightroom gives them (in its language), with " +
      "`ok_before` and `ok_after` (up to date), and a photo without AI masks is judged from that: updated, unchanged, or sent. Masks and Denoise " +
      "were seen listed; other AI edits are not yet tried. A photo Lightroom has locked is in `locked`, not started. " +
      `Not while a session is open. Not yet tried on a mask that is out of date. ${TIMED}`,
    schema: updateAiArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(updateAiSettings, args as z.infer<typeof updateAiArgs>),
  },
  {
    name: "lr_remove_photos",
    groups: ["library"],
    title: "Remove photos from the catalog",
    description:
      "Remove photos named by uuid (1-100) from the Lightroom catalog (Lightroom Classic 14.3 or later, else FEATURE_UNAVAILABLE). Their catalog edits " +
      "and metadata are lost; the files stay on disk. Ask the user first and pass confirm: true. A master is refused unless every one of its virtual " +
      "copies is named too (COPIES_NOT_INCLUDED, nothing removed). Lightroom shows the Library grid on the photos' folders (All Photographs if that fails; `source` says which) meanwhile, then its module, " +
      "folder or collection and the surviving selection are put back; if Lightroom has not removed them within 10 s (it may be asking the user to " +
      "confirm), `status` is failed and the grid stays on exactly those photos. Returns `removed`, `not_removed` and `missing` (uuids no photo has). " +
      "Not while a session is open, and a photo a stopped session left open is refused. Variants copies the user did not pick can be removed " +
      "this way after lr_end_session.",
    schema: removeArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(removePhotos, args as z.infer<typeof removeArgs>),
  },
];
