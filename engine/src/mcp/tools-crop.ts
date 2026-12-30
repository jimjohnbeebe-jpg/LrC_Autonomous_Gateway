// lr_crop outside an edit session (GitHub issue #363): the same crop, or one shape placed around each photo's subject, on up to 20
// photos; and one photo's crop choices, cut out of its render so that nothing is written, then kept as virtual copies. The
// frame math is lr_crop's own (params\crop-frame.ts, crop-place.ts), so mirrored photos are refused here too. Each photo is
// snapshotted first and put back when Lightroom did not take the crop. In a session lr_crop is session\crop.ts, unchanged.

import { z } from "zod";
import { cropDiffers, cropFrame, cropInView, cropKeys, cropSettings, cropView, placeCrop, ratioOf, wholeShape, type CropFrame, type CropRequest, type CropView, type SdkSettings, type UprightBox } from "../params/index.js";
import { contactSheet, cropRegion, markBox, markCut } from "../preview/index.js";
import { UNANSWERED, WRITE_TIMEOUT_MS, mayHaveLanded } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";
import { withHeldView } from "./held-view.js";
import { DECISIONS_PLUGIN, developTool, leftOpenOn, leftOpenReason, realBudget, timeout } from "./tools-develop.js";
import { putBackUnless } from "./tools-develop-panels.js";
import type { Budget } from "./tools-files.js";
import { PREVIEW_QUALITY, needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

type Item = { uuid: string; box?: UprightBox | undefined; subject?: UprightBox | undefined };
export type CropPhotosArgs = CropRequest & {
  uuids?: string[] | undefined;
  items?: Item[] | undefined;
  choices?: string[] | undefined;
  keep?: true | undefined;
  return_image?: string | undefined;
};

export const MAX_CROP_PHOTOS = 20;
const CELL_LONG_EDGE = 800;
const CHOICE_LONG_EDGE = 1600;
const SHEET_LONG_EDGE = 1600;
const sizeSchema = z.object({ width: z.number().positive(), height: z.number().positive() });
type Size = z.infer<typeof sizeSchema>;
type Plan = { keys: SdkSettings; subject_cut?: boolean; /** In place of a shape that cuts the subject: one that keeps it whole. */ instead?: string | null };

const itemsOf = (args: CropPhotosArgs): Item[] => args.items ?? (args.uuids ?? []).map((uuid) => ({ uuid }));

/** The photo's frame and pixel size, its crop in the whole photo's frame included. Throws when it cannot be cropped (mirrored, or no size). */
async function frameNow(ctx: ToolContext, uuid: string, sdk: SdkSettings): Promise<{ frame: CropFrame; size: Size; view: CropView }> {
  const size = sizeSchema.safeParse(await ctx.deps.client.request("get_context", { photo_uuid: uuid }));
  if (!size.success) throw new ToolError("CROP_FRAME_UNSUPPORTED", "Nothing was written: Lightroom did not give the photo's pixel size, which a crop needs.", false);
  const frame = cropFrame(sdk, size.data);
  return { frame, size: size.data, view: cropView(frame, size.data) };
}

/** The shape `aspect` in what the photo shows now, around the subject. "original" is the whole photo's shape. */
type Now = { frame: CropFrame; size: Size; view: CropView };
function shaped(aspect: string, now: Now, subject: UprightBox | undefined): Plan & { box: UprightBox; subject_cut: boolean } {
  const { frame, size, view } = now;
  const whole = view.aspect * (view.box.h / view.box.w); // the shown crop's shape over its share of the photo
  const ratio = ratioOf(aspect, whole);
  const placed = placeCrop(ratio, view.aspect, subject);
  return { keys: cropInView(frame, placed.box), ...placed, ...(placed.subject_cut && subject ? { instead: wholeShape(ratio, view.aspect, subject) } : {}) };
}

/** What is said of a shape that cuts the subject. */
const cutWarning = (instead: string | null | undefined): string =>
  `This shape cuts the subject: part of its box is outside the crop. ${instead ? `${instead} is a common shape close to it that holds the whole box, with a little room around it where one does.` : "No common shape holds the whole box: leave the photo's shape as it is, or take another part of the subject."}`;

export function cropPhotos(ctx: ToolContext, args: CropPhotosArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  if (args.choices) return cropChoices(ctx, args, itemsOf(args)[0] as Item);
  const items = new Map(itemsOf(args).map((i) => [i.uuid, i]));
  const { box, aspect, angle, reset } = args;
  const cells: Array<{ image: Buffer; label: string }> = [];
  const wantImage = args.return_image !== undefined && args.return_image !== "none";
  return developTool(ctx, "lr_crop", args, [...items.keys()], "pre-crop", budget, async (uuid, before, name) => {
    const item = items.get(uuid) as Item;
    ctx.deps.map.fromSdk(before); // refuses a process version the map does not read, before anything is sent
    const now = await frameNow(ctx, uuid, before);
    const plan: Plan = item.subject ? shaped(aspect as string, now, item.subject) : { keys: cropSettings({ box: item.box ?? box, aspect, angle, reset }, now.frame, now.size) };
    const cut = plan.subject_cut ? { warnings: [cutWarning(plan.instead)] } : {};
    const shown = (sdk: SdkSettings) => ({ before: now.view, after: cropView(cropFrame({ ...before, ...cropKeys(sdk) }, now.size), now.size) });
    // The crop is in Lightroom by then: a render that fails is said beside it, never in its place (Greptile, PR #457).
    const see = async (): Promise<Record<string, unknown>> => {
      if (!wantImage) return {};
      try {
        cells.push({ image: (await ctx.deps.previews.render({ longEdge: CELL_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid })).jpeg, label: String([...items.keys()].indexOf(uuid) + 1) });
        return {};
      } catch (err) {
        return { preview_error: `No picture of this photo: ${toToolError(err).message}` };
      }
    };
    if (!cropDiffers(plan.keys, before)) {
      return { ...(await see()), uuid, status: "unchanged", reason: "The photo already has this crop", read_back: before, ms: 0, crop: shown(before), ...cut };
    }
    const r = await ctx.deps.client.request("set_develop_settings", { photo_uuid: uuid, settings: plan.keys, history_name: `AVG crop ${name.slice(-6)}`, snapshot_name: name, direct: true }, timeout);
    const missing = cropDiffers(r.read_back, plan.keys) ? "the crop as asked" : null;
    const out = await putBackUnless(ctx, before, cropKeys, r, missing);
    const crop = shown(out.read_back);
    const seen = out === r && r.status === "set" ? await see() : {};
    return { ...out, ...seen, status: out.status === "set" ? "cropped" : out.status, crop, ...cut, decoded: { crop } };
  }, { plugin: DECISIONS_PLUGIN, why: "it has the set_develop_settings command" }).then(async (out) => {
    if (cells.length === 0) return out;
    const sheet = await contactSheet(cells, { longEdge: SHEET_LONG_EDGE, quality: PREVIEW_QUALITY });
    return { ...out, json: { ...out.json, sheet: "The photos as they are cropped now, numbered in the order given." }, image: sheet.jpeg };
  });
}

/** One photo's shapes side by side, nothing written; with `keep`, each becomes a virtual copy with that crop. */
function cropChoices(ctx: ToolContext, args: CropPhotosArgs, item: Item): Promise<ToolOutput> {
  return run(ctx, "lr_crop", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    if (args.keep) needPlugin(ctx, "lr_crop", DECISIONS_PLUGIN, "it has the copy_photo command");
    const look = async (): Promise<ToolOutput> => {
      const open = leftOpenOn(ctx, item.uuid);
      if (open) throw new ToolError("SESSION_LEFT_OPEN", `Nothing was changed: ${leftOpenReason(open.session_id)}.`, false, { session_id: open.session_id });
      const sdk = (await ctx.deps.client.request("get_settings", { photo_uuid: item.uuid })).settings;
      const now = await frameNow(ctx, item.uuid, sdk);
      const asked = (args.choices as string[]).map((aspect) => ({ aspect, ...shaped(aspect, now, item.subject) }));
      // Only shown: a copy is made of nothing but the shapes that were asked for.
      const added = args.keep ? [] : [...new Set(asked.flatMap((p) => p.instead ?? []))].filter((aspect) => !asked.some((p) => p.aspect === aspect));
      const plans = [...asked, ...added.map((aspect) => ({ aspect, ...shaped(aspect, now, item.subject) }))];
      const preview = await ctx.deps.previews.render({ longEdge: CHOICE_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: item.uuid });
      // The box is drawn, since all that is said of a shape is said of the box: one read too small cuts the subject in every shape.
      const { subject } = item;
      const cells = [subject ? { image: await markBox(preview.jpeg, subject, { width: preview.width, height: preview.height, quality: PREVIEW_QUALITY }), label: "NOW, SUBJECT BOX" } : { image: preview.jpeg, label: "NOW" }];
      for (const { aspect, box, subject_cut } of plans) {
        const cell = await cropRegion(preview.jpeg, box, { longEdge: CHOICE_LONG_EDGE, quality: PREVIEW_QUALITY });
        if (subject_cut) cells.push({ image: await markCut(cell.jpeg, { width: cell.width, height: cell.height, quality: PREVIEW_QUALITY }), label: `${aspect} CUTS THE BOX` });
        else cells.push({ image: cell.jpeg, label: added.includes(aspect) ? `${aspect} HOLDS THE BOX` : aspect });
      }
      const sheet = await contactSheet(cells, { longEdge: SHEET_LONG_EDGE, quality: PREVIEW_QUALITY });
      const choices: Array<Record<string, unknown>> = [];
      let stopped = false;
      for (const { aspect, keys, subject_cut, instead } of plans) {
        const after = cropView(cropFrame({ ...sdk, ...keys }, now.size), now.size);
        const kept = !args.keep ? null : stopped ? { copy: { status: "not_started" } } : await keepCopy(ctx, item.uuid, aspect, keys);
        if (kept && "unanswered" in kept && kept.unanswered) stopped = true;
        const why = subject_cut ? { warning: cutWarning(instead), instead } : added.includes(aspect) ? { added: `holds the whole subject box, in place of ${asked.filter((p) => p.instead === aspect).map((p) => p.aspect).join(" and ")}` } : {};
        choices.push({ aspect, crop: after, subject_cut, ...why, ...(kept ? { copy: kept.copy } : {}) });
      }
      const next = stopped
        ? "Lightroom stopped answering, so the shapes after that one were not started. A copy with status maybe_done may still appear or be cropped later: look for it by its copy_name (lr_search_photos) before asking for that shape again, or there may be two."
        : args.keep
        ? "The photo itself is as it was. lr_remove_photos with a copy's uuid removes that copy."
        : `Nothing was written. ${plans.some((p) => p.subject_cut) ? "A shape with subject_cut true, in a red frame on the sheet, cuts the subject: say so, never recommend it, and offer its `instead`. " : ""}${item.subject ? "Look at the white box on the first picture: if it does not hold the whole subject, a head with its hair and chin, call again with a larger one. " : ""}Show the user; then call again with only the shapes they want in \`choices\`, and keep: true, to make each a virtual copy.`;
      return { json: { uuid: item.uuid, crop: now.view, choices, next }, image: sheet.jpeg, log: { uuid: item.uuid, choices: args.choices, kept: args.keep === true } };
    };
    return sessions.whenIdle("lr_crop", () => (args.keep ? withHeldView(ctx, look) : look()));
  });
}

/** A virtual copy named after the shape, cropped. One failure does not stop the others, unless Lightroom did not answer: what it was sent may still be done. */
async function keepCopy(ctx: ToolContext, uuid: string, aspect: string, keys: SdkSettings): Promise<{ copy: Record<string, unknown>; unanswered?: boolean }> {
  const copy_name = `AVG ${aspect}`;
  let made: string | undefined;
  try {
    const r = await ctx.deps.client.request("copy_photo", { photo_uuid: uuid, copy_name }, { timeoutMs: WRITE_TIMEOUT_MS });
    const copy = r.copy;
    // Never crop the photo itself: only what is a copy and is not it.
    if (r.status !== "copied" || !copy?.uuid || copy.uuid === uuid || copy["is_virtual_copy"] !== true) throw new Error(r.reason ?? "Lightroom did not make the copy");
    made = copy.uuid;
    const { read_back } = await ctx.deps.client.request("apply_settings", { photo_uuid: made, settings: keys, history_name: `AVG crop ${aspect}` }, timeout);
    if (cropDiffers(read_back, keys)) throw new Error("Lightroom did not take the crop on the copy");
    return { copy: { status: "kept", uuid: made, copy_name } };
  } catch (err) {
    const { code, message: reason } = toToolError(err);
    if (mayHaveLanded(err)) return { copy: { status: "maybe_done", reason, copy_name, ...(made ? { uuid: made, note: "The copy is in the catalog; its crop may still follow." } : {}) }, unanswered: true };
    const left = made ? { uuid: made, copy_name, note: "The copy is in the catalog without the crop." } : {};
    return { copy: { status: "failed", reason, ...left }, unanswered: UNANSWERED.has(code) };
  }
}
