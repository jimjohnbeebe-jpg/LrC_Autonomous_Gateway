// lr_spot_variations (GitHub issue #372): the variation sheet. A spot removed with generative AI has several results, of which
// Lightroom shows one at a time; here each is rendered and all are put side by side, cut around the spot, and the user
// picks one by its id. Nothing assumes how many there are or what comes after the last: the calls go on until a result
// comes back that was seen before, or nothing changes. After the sheet the photo is put back from the snapshot taken
// first. That a variation changes the spot's stored fields is [inference] from the two "pm_patch_variations" a generated
// spot holds (params\spot-moves.ts); WORKED in Lightroom 16.1 [handle: docs/reports/phase11/SPOTS-372.md].

import { boxToView, isGenerated, othersKept, spotAt, spotPrint, spotReach, spotsOf, storedSpots, unstamped, type SdkSettings } from "../params/index.js";
import { contactSheet, cropRegion } from "../preview/index.js";
import { frameFor } from "../session/crop.js";
import { callCancelled } from "./call-context.js";
import { ToolError } from "./errors.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import { asItWas, putBackUnless, supported } from "./tools-develop-panels.js";
import { developTool, realBudget, type Answer } from "./tools-develop.js";
import { findSpot, leftAsIs, refused, step, type Found, type Stepped } from "./tools-spots.js";
import { PREVIEW_QUALITY, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type SpotVariationsArgs = { uuid: string; index: number; id: string; pick?: string | undefined };

/** Lightroom makes three at a time [community]; more than this many calls are not made. */
const MAX_VARIATIONS = 9;
/** How long a variation may take to show [inference]. */
const STEP_SECONDS = 15;
const RENDER_LONG_EDGE = 2000;
/** A cell shows the spot with this many times its reach around it, at least this share of the photo each way [inference]. */
const AROUND = 2.5;
const LEAST = 0.12;

type Region = { x: number; y: number; w: number; h: number };
/** The part of the preview around the spot, or all of it when Lightroom does not say where the spot is, or it is cropped out. */
async function around(ctx: ToolContext, f: Found): Promise<Region> {
  const all = { x: 0, y: 0, w: 1, h: 1 };
  const at = spotAt(f.spot);
  if (!at) return all;
  const half = Math.max(LEAST, spotReach(f.spot) * AROUND);
  const frame = await frameFor(f.before, () => ctx.deps.client.request("get_context", { photo_uuid: f.uuid }));
  if (frame.refused) return all;
  const b = boxToView(frame, { left: at.x - half, top: at.y - half, right: at.x + half, bottom: at.y + half });
  const [left, top, right, bottom] = [Math.max(0, b.left), Math.max(0, b.top), Math.min(1, b.right), Math.min(1, b.bottom)];
  return right - left < 0.02 || bottom - top < 0.02 ? all : { x: left, y: top, w: right - left, h: bottom - top };
}

type Seen = { print: string; image: Buffer };
const label = (i: number): string => String.fromCharCode(65 + i);
const putBackPart = (s: SdkSettings): unknown => unstamped(storedSpots(s));

/** Every variation rendered, the photo then put back; `sheet` gets the picture. */
async function compare(ctx: ToolContext, f: Found, name: string, sheet: (image: Buffer) => void): Promise<Answer> {
  const region = await around(ctx, f);
  const picture = async (): Promise<Buffer> => {
    ctx.deps.allowQuiet?.();
    const { jpeg } = await ctx.deps.previews.render({ longEdge: RENDER_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: f.uuid });
    return (await cropRegion(jpeg, region, { longEdge: IMAGE_MAX_EDGE / 2, quality: PREVIEW_QUALITY })).jpeg;
  };
  const seen: Seen[] = [{ print: spotPrint(f.spot), image: await picture() }];
  let spot = f.spot;
  let last = null as Stepped | null;
  let stopped: string | null = null;
  try {
    while (seen.length < MAX_VARIATIONS) {
      if (callCancelled()) throw new ToolError("CANCELLED", "The call was cancelled.", false);
      const r: Stepped = (last = await step(ctx, f, spot, name, { call: "next", seconds: STEP_SECONDS }, last));
      const now = r.spots?.[f.index - 1];
      if (r.status === "failed" || r.status === "skipped" || !now) {
        stopped = r.reason ?? "Lightroom did not answer with the spots";
        break;
      }
      const print = spotPrint(now);
      if (seen.some((s) => s.print === print)) break; // around once, or no other one
      spot = now;
      seen.push({ print, image: await picture() });
    }
  } catch (err) {
    stopped = err instanceof Error ? err.message : String(err);
  }
  if (!last) throw new ToolError("SPOT_NOT_CHANGED", `No variation could be shown: ${stopped ?? "Lightroom did not answer"}. Nothing was changed.`, true);
  // Put back, unless the user changed the spots meanwhile: `missing` is never null here, so that the snapshot is used.
  const { spots: _spots, acted: _acted, stays, ...answer } = last;
  const back = stays ? { ...answer, put_back: false } : last.snapshot ? await putBackUnless(ctx, f.before, putBackPart, { ...answer, status: "applied" }, "nothing") : { ...answer, put_back: true };
  const only = seen.length === 1;
  if (!only) sheet((await contactSheet(seen.map((s, i) => ({ image: s.image, label: `${label(i)}${i === 0 ? " NOW" : ""}` })), { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY })).jpeg);
  return {
    ...back,
    status: !only ? "compared" : stopped !== null ? "failed" : "no_variations",
    reason: only ? (stopped ?? "Lightroom shows no other result for this spot; lr_spots action refresh asks for new ones") : stopped !== null ? `not all of them: ${stopped}` : undefined,
    put_back: back["put_back"],
    ...(only ? {} : { variations: seen.map((s, i) => ({ cell: label(i), variation_id: s.print, ...(i === 0 ? { now: true } : {}) })) }),
    ...(back["put_back"] === false ? { left: `The photo was not put back: lr_apply_snapshot with id ${last.snapshot?.id} does it.` } : {}),
  };
}

/** Steps on until the spot shows the variation picked. */
async function choose(ctx: ToolContext, f: Found, name: string, pick: string): Promise<Answer> {
  if (spotPrint(f.spot) === pick) return { ...asItWas(f.uuid, f.before), spots: spotsOf(f.listed) };
  const seen = new Set([spotPrint(f.spot)]);
  let spot = f.spot;
  let last = null as Stepped | null;
  let found = false;
  while (!found && seen.size <= MAX_VARIATIONS) {
    const r: Stepped = (last = await step(ctx, f, spot, name, { call: "next", seconds: STEP_SECONDS }, last));
    const now = r.spots?.[f.index - 1];
    if (r.status === "failed" || r.status === "skipped" || !now) break;
    const print = spotPrint(now);
    if (seen.has(print)) break;
    seen.add(print);
    spot = now;
    found = print === pick;
  }
  if (last?.stays) return leftAsIs(last);
  const { spots: after, acted: _acted, ...answer } = last as Stepped;
  const took = found && after !== undefined && othersKept(f.listed, after, f.index);
  const out = await putBackUnless(ctx, f.before, putBackPart, answer, took ? null : `variation ${pick} of spot ${f.index}; compare them again, as new results replace the old ones`);
  return { ...out, ...(out.status === "applied" && after ? { spots: spotsOf(after) } : {}) };
}

export async function spotVariations(ctx: ToolContext, args: SpotVariationsArgs): Promise<ToolOutput> {
  let image: Buffer | undefined;
  const out = await developTool(ctx, "lr_spot_variations", args, [args.uuid], args.pick === undefined ? "pre-variations" : "pre-variation-pick", realBudget(), async (_uuid, before, name) => {
    supported(ctx, before);
    const f = await findSpot(ctx, before, args, "lr_spot_variations");
    if (!isGenerated(f.spot)) throw refused(`Spot ${f.index} has no variations: only spots removed with generative AI do (lr_spots action set_type, type remove, generative_ai true, if the user wants that).`);
    return args.pick === undefined ? compare(ctx, f, name, (jpeg) => void (image = jpeg)) : choose(ctx, f, name, args.pick);
  });
  return image ? { ...out, image } : out;
}
