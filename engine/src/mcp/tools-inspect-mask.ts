// lr_inspect_mask (GitHub issue #400): the real shape of one mask, feather included, and whether its edge sits on the
// photo's. Lightroom gives no picture of a mask, so it is measured (metrics\mask-matte.ts): on a temporary virtual copy
// every mask is hidden and the photo rendered as it is and with a mask over all of it moving its exposure in four steps,
// then with this mask alone moving its area by the whole push. Where one push leaves places it cannot measure, as dark ones
// that a push down drives to black, the same is done the other way. A mask keeps its shape on a virtual copy, the ten kinds tried
// (linear, radial, luminance, color range, brush, sky, landscape sky, mountains, ground, vegetation) [handle: docs\reports\
// phase11\PARITY-PROBES.md P10, on PR #442, Lightroom 16.1]; other kinds are [unverified].
// The photo itself is only read and rendered. Everything that can be refused is refused before the copy; from the copy
// on, a failure still removes it (compare-copies.ts) and names it when that fails.

import { randomUUID } from "node:crypto";
import { NOTICEABLE, maskEdges, maskMatte, type EdgeCheck, type EdgeFault, type MaskMatte, type Push } from "../metrics/index.js";
import { aiDigests, aiPartsComputed, hideMasks, maskNames, onlyMask, readTable, summarize, tableSettings, verifyTable, wholePhoto, type Correction, type MaskSummary, type SdkSettings } from "../params/index.js";
import { mattePanels, type RenderedPreview } from "../preview/index.js";
import { callCancelled } from "./call-context.js";
import { COPY_TIMING, TempCopies, type CopyTiming, type LeftBehind } from "./compare-copies.js";
import { ToolError, originalMissing, toToolError } from "./errors.js";
import { selectionFields } from "./held-view.js";
import { IMAGE_MAX_EDGE } from "./image-cap.js";
import { selected } from "./tools-compare-edits.js";
import { DECISIONS_PLUGIN, leftOpenOn, leftOpenReason } from "./tools-develop.js";
import { DEFAULT_LONG_EDGE, PREVIEW_QUALITY, needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type InspectMaskArgs = { uuid: string; mask_id?: string | undefined; check_edge?: boolean | undefined };

/** In stops; the mask's slider takes -4 to 4 (mask-table.ts LOCAL_PARAMS). Down by default: it keeps bright places measurable. Up on a dark photo, where down leaves nothing to tell apart [inference: the figures]. */
const PUSH = { down: -4, up: 3 } as const;
/** A photo whose median L* is under this is pushed up [inference]. */
const DARK_L = 22;
/** With more of the picture than this too dark or too bright to measure, nothing is said about the mask; over the second, an empty one is not called empty; over the third, it is said [inference]. */
const UNSURE = { nothing: 90, empty: 5, named: 1 } as const;
/** With more of the picture than this not measured by the first push, a second one goes the other way, five renders more [inference]. */
const SECOND_PUSH_PCT = 0.5;

type Photo = { filename: string | null; settings: SdkSettings; entries: Correction[]; mask: Correction; info: MaskSummary; now: RenderedPreview };
type Shape = { matte: MaskMatte; edges: EdgeCheck | null; pushes: number[] };

export function inspectMask(ctx: ToolContext, args: InspectMaskArgs, timing: CopyTiming = COPY_TIMING): Promise<ToolOutput> {
  return run(ctx, "lr_inspect_mask", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_inspect_mask", DECISIONS_PLUGIN, "it has the commands that make and remove the copy");
    return sessions.whenIdle("lr_inspect_mask", () => inspect(ctx, args, timing));
  });
}

const render = (ctx: ToolContext, uuid: string): Promise<RenderedPreview> => {
  ctx.deps.allowQuiet?.();
  return ctx.deps.previews.render({ longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
};

/** The mask asked for, or the photo's only one. */
function pick(entries: Correction[], id: string | undefined): Correction {
  const masks = maskNames(entries);
  if (entries.length === 0) throw new ToolError("MASK_NOT_FOUND", "This photo has no masks. No copy was made.", false);
  if (id === undefined && entries.length > 1) throw new ToolError("INVALID_ARGUMENTS", "This photo has several masks: call again with the mask_id of one of details.masks. No copy was made.", false, { masks });
  const at = id === undefined ? 0 : masks.findIndex((m) => m.id === id);
  if (at < 0) throw new ToolError("MASK_NOT_FOUND", `No mask has id ${id} on this photo; details.masks lists them. No copy was made.`, false, { masks });
  return entries[at] as Correction;
}

/** The photo read and rendered as it is, or a refusal; nothing is sent that changes anything. */
async function prepare(ctx: ToolContext, args: InspectMaskArgs): Promise<Photo> {
  const { client, map } = ctx.deps;
  const open = leftOpenOn(ctx, args.uuid);
  if (open) throw new ToolError("SESSION_LEFT_OPEN", `No copy was made: ${leftOpenReason(open.session_id)}.`, false, { session_id: open.session_id });
  const photo = await client.request("get_context", { photo_uuid: args.uuid });
  const filename = typeof photo["filename"] === "string" ? photo["filename"] : null;
  if (photo["file_format"] === "VIDEO") throw new ToolError("VIDEO_NOT_SUPPORTED", `${filename ?? args.uuid} is a video; it has no masks.`, false);
  const missing = originalMissing(photo);
  if (missing) throw missing;
  const settings = (await client.request("get_settings", { photo_uuid: args.uuid })).settings;
  map.fromSdk(settings); // a legacy or unknown process version is refused here
  const entries = readTable(settings);
  const mask = pick(entries, args.mask_id);
  const info = summarize(mask);
  if (!aiPartsComputed(mask)) {
    throw new ToolError("AI_MASK_UNFINISHED", `Lightroom has no result for the mask "${info.name}": it has not computed it, or found nothing for it, so the mask is empty. No copy was made. lr_update_ai_settings computes it; if it stays like this, Lightroom found nothing.`, false, { mask_id: info.id });
  }
  return { filename, settings, entries, mask, info, now: await render(ctx, args.uuid) };
}

async function inspect(ctx: ToolContext, args: InspectMaskArgs, timing: CopyTiming): Promise<ToolOutput> {
  const photo = await prepare(ctx, args);
  const before = await selected(ctx);
  const tag = `AVG xray ${randomUUID().slice(0, 8)}`;
  const copies = new TempCopies(ctx, { uuid: args.uuid, filename: photo.filename }, tag, timing);
  let shape: Shape | null = null;
  let failed: ToolError | null = null;
  let cleaned: Awaited<ReturnType<TempCopies["removeAll"]>>;
  try {
    ctx.deps.allowQuiet?.();
    shape = await measure(ctx, photo, (await copies.make(1)).uuid, tag, timing, args.check_edge !== false);
  } catch (err) {
    failed = toToolError(err, ctx.deps.client.hello());
  } finally {
    cleaned = await copies.removeAll();
  }
  const after = await selected(ctx);
  const left: { left_behind?: LeftBehind[] } = cleaned.left_behind.length > 0 ? { left_behind: cleaned.left_behind } : {};
  const kept = { ...left, copies_removed: cleaned.removed, ...selectionFields(before === null || after === null ? null : before === after, cleaned.filter_restored) };
  if (!shape) {
    const e = failed as ToolError;
    throw new ToolError(e.code, `${e.message} The photo itself was not changed.${left.left_behind ? " A temporary copy may still be in the catalog: tell the user first (details.left_behind says what to do)." : ""}`, e.recoverable, { ...(e.details as object | undefined), ...kept });
  }
  return answer(args, photo, shape, kept);
}

/** The copy's renders and what they say. */
async function measure(ctx: ToolContext, photo: Photo, copy: string, tag: string, timing: CopyTiming, checkEdge: boolean): Promise<Shape> {
  const { client } = ctx.deps;
  const { entries, info } = photo;
  const digests = JSON.stringify(aiDigests(entries, info.id));
  const same = (sdk: SdkSettings): void => {
    if (JSON.stringify(aiDigests(readTable(sdk), info.id)) !== digests) throw new ToolError("COPY_DIFFERS", "Lightroom computed the mask again on the temporary copy, so what was measured may not be the photo's mask.", true);
  };
  const shown = async (table: Correction[]): Promise<RenderedPreview> => {
    if (callCancelled()) throw new ToolError("CANCELLED", "The call was cancelled.", false);
    ctx.deps.allowQuiet?.();
    const r = await client.request("apply_settings", { photo_uuid: copy, settings: tableSettings(table, false), history_name: tag }, { timeoutMs: timing.writeMs });
    const wrong = verifyTable(table, r.read_back);
    if (wrong.length > 0) throw new ToolError("WRITE_NOT_TAKEN", `Lightroom did not take the temporary copy's settings as written (${wrong.join("; ")}).`, true);
    return render(ctx, copy);
  };
  const own = (await client.request("get_settings", { photo_uuid: copy })).settings;
  same(own);
  const off = await shown(hideMasks(entries, "all"));
  const first = off.metrics.perceptual.L.p50 < DARK_L ? PUSH.up : PUSH.down;
  const pushed = async (push: number): Promise<Push> => {
    const whole = async (share: number): Promise<Buffer> => (await shown(wholePhoto(entries, push * share))).jpeg;
    return { whole: [await whole(0.25), await whole(0.5), await whole(0.75), await whole(1)], masked: (await shown(onlyMask(entries, info.id, push))).jpeg };
  };
  const pushes = [first];
  const one = await pushed(first);
  let matte = await maskMatte({ off: off.jpeg, pushes: [one] });
  if (matte && matte.unsure_pct > SECOND_PUSH_PCT) {
    pushes.push(first === PUSH.down ? PUSH.up : PUSH.down);
    matte = await maskMatte({ off: off.jpeg, pushes: [one, await pushed(pushes[1] as number)] });
  }
  same((await client.request("get_settings", { photo_uuid: copy })).settings); // computed again meanwhile
  if (!matte) throw new ToolError("COPY_DIFFERS", "The temporary copy's renders are not all of one size, so the mask could not be measured.", true);
  if (matte.unsure_pct > UNSURE.nothing) throw new ToolError("MASK_NOT_MEASURED", `${matte.unsure_pct} % of the photo is too dark or too bright to tell whether a mask acts there, so its shape could not be measured. Try again with the photo's exposure nearer to normal.`, false, { unsure_pct: matte.unsure_pct });
  if (!checkEdge || !info.active || matte.covered_pct === 0) return { matte, edges: null, pushes };
  const alone = entries.every((e) => summarize(e).id === info.id || !summarize(e).active);
  const without = alone ? off : await shown(hideMasks(entries, info.id));
  return { matte, edges: await maskEdges(matte, without.jpeg, photo.now.jpeg), pushes };
}

/** Only a fault one can see is boxed. */
const boxes = (f: EdgeFault | null | undefined): EdgeFault["places"] => (f?.noticeable ? f.places : []);
const pct = (v: number): number => Math.round(v);

/** What to do about a rim or a spill. The share is worked out from the strongest stretches, not from the
 * middle one: at the share that fitted the middle a sky's spill still showed on 7.3 % of its edge [handle: docs\reports\phase11\MASK-XRAY-400.md
 * "Run 6"]. That the change follows the sliders evenly is [inference], so the text promises nothing and asks for another look. */
function advice(kind: "halo" | "spill", f: EdgeFault, mask: MaskSummary): string {
  const keep = Math.max(5, Math.floor((NOTICEABLE / f.strong) * 90));
  const what = kind === "halo" ? `Along ${pct(f.share_pct)} % of the checked edge a rim about ${f.width_px} px wide keeps its old look` : `Along ${pct(f.share_pct)} % of the checked edge the edit reaches about ${f.width_px} px too far`;
  // An inverted radial selects outside its oval, so its edge moves the other way.
  const outward = (kind === "halo") !== (mask.kind === "radial" && mask.inverted);
  const shaped = mask.kind === "radial" || mask.kind === "linear" ? ` Or move its edge ${outward ? "out" : "in"} with lr_edit_mask geometry, or give it a wider feather.` : "";
  return `${what}. Sliders at about ${keep} % of their values make it weaker, and may be enough: check again with lr_inspect_mask.${shaped} If it still shows, or the user wants the full strength, only a better edge helps${mask.kind === "radial" || mask.kind === "linear" ? "" : ", which no tool here can give this kind of mask"}: they can ${kind === "halo" ? "add to" : "subtract from"} the mask with a brush at the boxed places in Lightroom.`;
}

function edgeReport({ matte, edges }: Shape, mask: MaskSummary, asked: boolean): Record<string, unknown> {
  if (!asked) return {};
  if (matte.covered_pct === 0) return { edge: { checked: false, reason: "No part of the mask was measured, so it has no edge to check." } };
  if (!mask.active) return { edge: { checked: false, reason: "The mask is hidden, so its edit does not show on the photo." } };
  if (!edges) return { edge: { checked: false, reason: "The renders were not of one size." } };
  if (edges.checked_pct < 5) return { edge: { checked: false, reason: edges.soft_pct > 50 ? "The mask's edge is soft, so there is no line to compare with the photo's." : "The photo has no clear edge where the mask ends.", ...edges } };
  const found = (["halo", "spill"] as const).flatMap((kind) => (edges[kind] ? [{ kind, fault: edges[kind] }] : []));
  const seen = found.filter((f) => f.fault.noticeable);
  if (seen.length > 0) return { edge: { checked: true, verdict: seen.map((f) => f.kind).join(" and "), ...edges, fixes: seen.map((f) => advice(f.kind, f.fault, mask)) } };
  if (found.length === 0) return { edge: { checked: true, verdict: "clean", ...edges } };
  return { edge: { checked: true, verdict: "clean to the eye", ...edges, note: `Measured, but too thin and faint to be seen at a normal look: ${found.map((f) => `${f.kind} ${f.fault.width_px} px, ${f.fault.visible}`).join("; ")}. Leave the mask as it is, unless the user sees something there at 100 %.` } };
}

async function answer(args: InspectMaskArgs, photo: Photo, shape: Shape, kept: Record<string, unknown>): Promise<ToolOutput> {
  const { matte, edges, pushes } = shape;
  const { info } = photo;
  const nothing = matte.covered_pct === 0;
  const empty = nothing && matte.unsure_pct > UNSURE.empty ? null : nothing;
  let note: string | null = null;
  const panels = await mattePanels(photo.now.jpeg, matte, { halo: boxes(edges?.halo), spill: boxes(edges?.spill) }, { longEdge: IMAGE_MAX_EDGE, quality: PREVIEW_QUALITY })
    .catch((err: unknown) => void (note = `The image could not be put together: ${toToolError(err).message}`));
  const json = {
    ok: true,
    uuid: args.uuid,
    ...kept,
    mask: { id: info.id, name: info.name, kind: info.kind, active: info.active },
    empty,
    ...(nothing ? { empty_note: empty ? "The mask covers nothing on this photo, or under 0.02 % of it, which is too little to measure: look at the picture." : `Nothing was measured, but ${matte.unsure_pct} % of the photo is too dark or too bright to tell: the mask may lie there.` } : {}),
    shape: { covered_pct: matte.covered_pct, full_pct: matte.full_pct, soft_pct: matte.soft_pct, box: matte.box, unsure_pct: matte.unsure_pct },
    // A mask drawn right beside black trees showed a ragged patch over them that it does not have [handle: docs\reports\phase11\RESET-BRUSH.md "Observed"].
    ...(!nothing && matte.unsure_pct >= UNSURE.named ? { unsure_note: `${matte.unsure_pct} % of the photo is nearly black or white, so the mask was not measured there but guessed from around it: a ragged patch over such a place may not be in the mask, and \`shape\` and its box count it too. Do not move or reshape the mask because of it.` } : {}),
    ...edgeReport(shape, info, args.check_edge !== false),
    ...(panels ? { image: { width: panels.width, height: panels.height, panels: panels.panels } } : { note }),
    undo_note: "The photo itself was not changed. Lightroom's Edit > Undo may bring the removed copy back: do not call lr_undo_last_step for this.",
  };
  return { json, ...(panels ? { image: panels.jpeg } : {}), log: { mask_id: info.id, pushes, empty, covered_pct: matte.covered_pct, ...kept } };
}
