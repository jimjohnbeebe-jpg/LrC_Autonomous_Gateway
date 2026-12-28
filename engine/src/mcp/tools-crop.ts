// lr_crop outside an edit session (GitHub issue #363): the same crop, or one shape placed around each photo's subject, on up to 20
// photos; and one photo's crop choices, cut out of its render so that nothing is written, then kept as virtual copies. The
// frame math is lr_crop's own (params\crop-frame.ts, crop-place.ts), so mirrored photos are refused here too. Each photo is
// snapshotted first and put back when Lightroom did not take the crop. In a session lr_crop is session\crop.ts, unchanged.

import { z } from "zod";
import { cropDiffers, cropFrame, cropInView, cropKeys, cropSettings, cropView, placeCrop, ratioOf, type CropFrame, type CropRequest, type CropView, type SdkSettings, type UprightBox } from "../params/index.js";
import { contactSheet, cropRegion } from "../preview/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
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
type Plan = { keys: SdkSettings; subject_cut?: boolean };

const itemsOf = (args: CropPhotosArgs): Item[] => args.items ?? (args.uuids ?? []).map((uuid) => ({ uuid }));

/** The photo's frame and pixel size, its crop in the whole photo's frame included. Throws when it cannot be cropped (mirrored, or no size). */
async function frameNow(ctx: ToolContext, uuid: string, sdk: SdkSettings): Promise<{ frame: CropFrame; size: Size; view: CropView }> {
  const size = sizeSchema.safeParse(await ctx.deps.client.request("get_context", { photo_uuid: uuid }));
  if (!size.success) throw new ToolError("CROP_FRAME_UNSUPPORTED", "Nothing was written: Lightroom did not give the photo's pixel size, which a crop needs.", false);
  const frame = cropFrame(sdk, size.data);
  return { frame, size: size.data, view: cropView(frame, size.data) };
}

/** The shape `aspect` in what the photo shows now, around the subject. "original" is the whole photo's shape. */
function shaped(aspect: string, now: { frame: CropFrame; size: Size; view: CropView }, subject: UprightBox | undefined): Plan & { box: UprightBox; subject_cut: boolean } {
  const { frame, size, view } = now;
  const whole = view.aspect * (view.box.h / view.box.w); // the shown crop's shape over its share of the photo
  const placed = placeCrop(ratioOf(aspect, whole), view.aspect, subject);
  return { keys: cropInView(frame, placed.box), ...placed };
}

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
    const cut = plan.subject_cut ? { warnings: ["This shape cannot hold the whole subject: part of it is cut off."] } : {};
    const shown = (sdk: SdkSettings) => ({ before: now.view, after: cropView(cropFrame({ ...before, ...cropKeys(sdk) }, now.size), now.size) });
    const see = async (): Promise<void> => {
      if (wantImage) cells.push({ image: (await ctx.deps.previews.render({ longEdge: CELL_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid })).jpeg, label: String([...items.keys()].indexOf(uuid) + 1) });
    };
    if (!cropDiffers(plan.keys, before)) {
      await see();
      return { uuid, status: "unchanged", reason: "The photo already has this crop", read_back: before, ms: 0, crop: shown(before), ...cut };
    }
    const r = await ctx.deps.client.request("set_develop_settings", { photo_uuid: uuid, settings: plan.keys, history_name: `AVG crop ${name.slice(-6)}`, snapshot_name: name, direct: true }, timeout);
    const missing = cropDiffers(r.read_back, plan.keys) ? "the crop as asked" : null;
    const out = await putBackUnless(ctx, before, cropKeys, r, missing);
    const crop = shown(out.read_back);
    if (out === r && r.status === "set") await see();
    return { ...out, status: out.status === "set" ? "cropped" : out.status, crop, ...cut, decoded: { crop } };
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
      const plans = (args.choices as string[]).map((aspect) => ({ aspect, ...shaped(aspect, now, item.subject) }));
      const preview = await ctx.deps.previews.render({ longEdge: CHOICE_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: item.uuid });
      const cells = [{ image: preview.jpeg, label: "NOW" }];
      const choices: Array<Record<string, unknown>> = [];
      for (const { aspect, keys, box, subject_cut } of plans) {
        cells.push({ image: (await cropRegion(preview.jpeg, box, { longEdge: CHOICE_LONG_EDGE, quality: PREVIEW_QUALITY })).jpeg, label: aspect });
        const after = cropView(cropFrame({ ...sdk, ...keys }, now.size), now.size);
        const kept = args.keep ? { copy: await keepCopy(ctx, item.uuid, aspect, keys) } : {};
        choices.push({ aspect, crop: after, subject_cut, ...kept });
      }
      const sheet = await contactSheet(cells, { longEdge: SHEET_LONG_EDGE, quality: PREVIEW_QUALITY });
      const next = args.keep
        ? "The photo itself is as it was. lr_remove_photos with a copy's uuid removes that copy."
        : "Nothing was written. Show the user; then call again with only the shapes they want in `choices`, and keep: true, to make each a virtual copy.";
      return { json: { uuid: item.uuid, crop: now.view, choices, next }, image: sheet.jpeg, log: { uuid: item.uuid, choices: args.choices, kept: args.keep === true } };
    };
    return sessions.whenIdle("lr_crop", () => (args.keep ? withHeldView(ctx, look) : look()));
  });
}

/** A virtual copy named after the shape, cropped. One failure does not stop the others. */
async function keepCopy(ctx: ToolContext, uuid: string, aspect: string, keys: SdkSettings): Promise<Record<string, unknown>> {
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
    return { status: "kept", uuid: made, copy_name };
  } catch (err) {
    const left = made ? { uuid: made, copy_name, note: "The copy is in the catalog without the crop." } : {};
    return { status: "failed", reason: toToolError(err).message, ...left };
  }
}
