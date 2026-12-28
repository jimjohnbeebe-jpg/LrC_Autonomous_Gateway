// GitHub issue #309 (upstream v0.32.0 parity): lr_set_lens_blur, lr_edit_point_colors and lr_spots; the plugin's LensBlur.lua,
// PointColors.lua and Spots.lua. Issue #356: lr_set_reflection_removal (Reflection.lua). Upstream's names, for users of both: set_lens_blur, edit_point_colors, list_spots,
// update_spot, delete_spot [upstream claim: Automaat/lightroom-mcp c1cda03, server\src\tool-contracts.ts]. As the other
// Develop tools (tools-develop.ts developTool): between sessions, photo by photo, a snapshot first. The plugin makes the
// controller calls and reports; whether the stored settings now hold what was asked is judged here (params\
// develop-panels.ts), and a photo that does not hold it is put back from its snapshot. A plugin older than these commands
// answers unknown_command, which reaches Claude as FEATURE_UNAVAILABLE (errors.ts).

import {
  GLOBAL_POINT_COLORS_KEY, LENS_BLUR_KEY, OPACITY_SPOT_TYPE, bokehMoved, depthLayerOf, differingSettings, focalByHand, globalPointColorsOf, globalSwatchRequest, lensBlurMissing, lensBlurOf, lensBlurStored,
  lensBlurWrites, pointColorsTook, roundedSource, spotOpacity, spotsOf, spotsTook, storedSpots, unstamped, type LensBlurRequest, type PointColorsOp, type SdkSettings,
} from "../params/index.js";
import { AI_WRITE_TIMEOUT_MS } from "../sync/masks.js";
import { ToolError, toToolError } from "./errors.js";
import { withHeldView } from "./held-view.js";
import type { Budget } from "./tools-files.js";
import { developTool, realBudget, timeout, type Answer, type Changes } from "./tools-develop.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type SetLensBlurArgs = { uuids: string[] } & LensBlurRequest;
export type EditPointColorsArgs = { uuids: string[] } & PointColorsOp;
export type SetReflectionRemovalArgs = { uuids: string[]; active: boolean; amount?: number | undefined; quality?: "preview" | "standard" | "best" | undefined };
export type SpotsArgs = { uuid: string; action: "list" | "set_opacity" | "delete"; index?: number | undefined; id?: string | undefined; opacity?: number | undefined; confirm?: true | undefined };

/** Decoded parts before and after, shown on the photo and, where they differ, in its `changed` (Greptile on PR #317). */
const both = (parts: Changes["changed"]) => ({ ...parts, decoded: parts });

type Judged = Pick<Answer, "uuid" | "status" | "reason" | "snapshot" | "read_back" | "ms"> & Record<string, unknown>;

/**
 * `r` as it is when the stored settings hold the change (`missing` null); else, once a snapshot was taken, the photo put
 * back from it: `put_back` says whether `part` of the settings then reads as before.
 */
export async function putBackUnless(ctx: ToolContext, before: SdkSettings, part: (s: SdkSettings) => unknown, r: Judged, missing: string | null): Promise<Judged> {
  if (r.status === "skipped" || !r.snapshot || (r.status !== "failed" && missing === null)) return r;
  const reason = r.status === "failed" ? (r.reason ?? "Lightroom did not make the change") : `Lightroom did not store ${missing}`;
  const status = r.status === "failed" ? "failed" : "not_taken";
  try {
    const { read_back } = await ctx.deps.client.request("apply_snapshot", { photo_uuid: r.uuid, snapshot_id: r.snapshot.id, restore_view: true, put_back: true }, timeout);
    const put_back = differingSettings({ part: part(before) }, { part: part(read_back) }).length === 0;
    return { ...r, status, put_back, read_back, reason: `${reason}; the photo was put back from the snapshot${put_back ? "" : ", but this part does not read as before: look at the photo"}` };
  } catch (err) {
    return { ...r, status, put_back: false, reason: `${reason}; putting the photo back failed (${toToolError(err).message}): lr_apply_snapshot with id ${r.snapshot.id} puts it back` };
  }
}

/** Refuses a process version the map does not read, before anything is sent, as lr_set_develop_settings does. */
const supported = (ctx: ToolContext, before: SdkSettings): void => void ctx.deps.map.fromSdk(before);
const asItWas = (uuid: string, before: SdkSettings): Judged => ({ uuid, status: "unchanged", read_back: before, ms: 0 });

// Lightroom rebuilt the depth layer 3.2 and 5.0 s after the update was asked for [handle: docs\reports\phase11\DEVELOP-309.md "Run 3"]; 15 s is [inference].
const LAYER_WAIT_MS = 15_000;
const LAYER_POLL_MS = 250;

/**
 * After a focus range is written: marks it as set by hand, then, with Lens Blur on, has Lightroom rebuild the depth layer
 * it computed for the old range. Without both, the next export of the photo opens Lightroom's window "AI Updates
 * Recommended" and waits for a click [handle: docs\reports\phase11\DEVELOP-309.md "Run 3"].
 */
async function holdFocus(ctx: ToolContext, r: Judged, on: boolean, budget: Budget): Promise<Judged> {
  const { client } = ctx.deps;
  try {
    const { read_back } = await client.request("apply_settings", { photo_uuid: r.uuid, settings: focalByHand(r.read_back), history_name: "AVG Lens Blur focus range" }, timeout);
    if (!on) return { ...r, read_back };
    await client.request("update_ai_settings", { photo_uuid: r.uuid }, timeout);
    for (const until = budget.now() + LAYER_WAIT_MS; ; await new Promise((resolve) => setTimeout(resolve, LAYER_POLL_MS))) {
      const now = (await client.request("get_settings", { photo_uuid: r.uuid })).settings;
      if (depthLayerOf(now) !== depthLayerOf(read_back)) return { ...r, read_back: now };
      if (budget.now() >= until) return { ...r, read_back: now, note: "Lightroom made no new depth map for this focus range in 15 s; the one it had may already fit. If a preview or export of the photo hangs, Lightroom is asking about AI updates: the user clicks Export there." };
    }
  } catch (err) {
    return { ...r, status: "failed", reason: `keeping the focus range failed (${toToolError(err).message})` };
  }
}

export function setLensBlur(ctx: ToolContext, args: SetLensBlurArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const { uuids, ...ask } = args;
  return developTool(ctx, "lr_set_lens_blur", args, uuids, "pre-lens-blur", budget, async (uuid, before, name) => {
    supported(ctx, before);
    const shown = (after: SdkSettings) => both({ lens_blur: { before: lensBlurOf(before), after: lensBlurOf(after) } });
    if ((ask.bokeh === undefined || ask.bokeh === lensBlurOf(before)?.bokeh) && lensBlurMissing(before, ask).length === 0) return { ...asItWas(uuid, before), ...shown(before) };
    const set = await ctx.deps.client.request("set_lens_blur", { photo_uuid: uuid, snapshot_name: name, ...lensBlurWrites(ask), stored: lensBlurStored(ask) }, timeout);
    const r = ask.focal_range && set.status !== "failed" && set.status !== "skipped" ? { ...set, ...(await holdFocus(ctx, set, ask.active !== false, budget)) } : set;
    const missing = lensBlurMissing(r.read_back, ask);
    if (ask.bokeh !== undefined && (r.bokeh !== ask.bokeh || (r.bokeh_before !== ask.bokeh && !bokehMoved(before, r.read_back)))) missing.push("bokeh");
    const out = await putBackUnless(ctx, before, (s) => s[LENS_BLUR_KEY] ?? [], r, missing.length > 0 ? missing.join(", ") : null);
    return { ...out, ...shown(out.read_back) };
  });
}

export function editPointColors(ctx: ToolContext, args: EditPointColorsArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const { uuids, ...asked } = args;
  const op = roundedSource(asked);
  return developTool(ctx, "lr_edit_point_colors", args, uuids, "pre-point-color", budget, async (uuid, before, name) => {
    supported(ctx, before);
    const had = globalPointColorsOf(before);
    const swatches = globalSwatchRequest(op, had);
    const shown = (after: SdkSettings) => both({ point_colors: { before: had, after: globalPointColorsOf(after) } });
    if (op.action !== "add" && pointColorsTook(had, had, op)) return { ...asItWas(uuid, before), ...shown(before) };
    const r = await ctx.deps.client.request("edit_point_colors", { photo_uuid: uuid, snapshot_name: name, swatches }, timeout);
    const took = pointColorsTook(had, globalPointColorsOf(r.read_back), op);
    const out = await putBackUnless(ctx, before, (s) => s[GLOBAL_POINT_COLORS_KEY] ?? [], r, took ? null : `the Point Color ${op.action} as asked`);
    return { ...out, ...shown(out.read_back) };
  });
}

/**
 * Judged by the panel after the change, which Reflection.lua waits for until the stored settings agree, and by those
 * settings, which must have changed too. A put-back is checked on the settings the change touched, or on all when none had
 * changed yet: one Lightroom stores later is then seen.
 */
export function setReflectionRemoval(ctx: ToolContext, args: SetReflectionRemovalArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const { uuids, ...ask } = args;
  return developTool(ctx, "lr_set_reflection_removal", args, uuids, "pre-reflection", budget, async (uuid, before, name) => {
    supported(ctx, before);
    const { before: had = null, after: has = null, ...r } = await ctx.deps.client.request("set_reflection_removal", { photo_uuid: uuid, snapshot_name: name, ...ask }, { timeoutMs: AI_WRITE_TIMEOUT_MS });
    const wrong: string[] = (["amount", "quality"] as const).filter((k) => ask[k] !== undefined && has?.[k] !== ask[k]);
    if ((has?.on === true) !== ask.active) wrong.unshift(`Reflection Removal ${ask.active ? "on" : "off"}`);
    if (r.status === "unchanged") wrong.push("the change the Develop panel showed"); // judged only after a snapshot, that is after a write
    const missing = wrong.length > 0 ? wrong.join(", ") : null;
    const touched = differingSettings(before, r.read_back);
    const out = await putBackUnless(ctx, before, (s) => (touched.length > 0 ? touched.map((k) => s[k] ?? null) : s), r, missing);
    const asItStood = out["put_back"] === true || (r.snapshot === undefined && r.status !== "applied"); // put back, or nothing was written: a skipped photo too
    const after = asItStood ? had : out["put_back"] === false ? null : has;
    return { ...out, ...both({ reflection_removal: { before: had, after } }) };
  });
}

const refused = (message: string): ToolError => new ToolError("INVALID_ARGUMENTS", `${message} Nothing was changed.`, false);

export function spots(ctx: ToolContext, args: SpotsArgs): Promise<ToolOutput> {
  const { uuid, action, index, opacity } = args;
  if (action === "list") {
    return run(ctx, "lr_spots", args, async () => {
      const sessions = sessionTools(ctx);
      await ctx.deps.ensureBridge();
      return sessions.whenIdle("lr_spots", () => withHeldView(ctx, async () => {
        const r = await ctx.deps.client.request("list_spots", { photo_uuid: uuid }, timeout);
        return { json: { uuid: r.uuid, count: r.spots.length, spots: spotsOf(r.spots) }, log: { count: r.spots.length } };
      }));
    });
  }
  return developTool(ctx, "lr_spots", args, [uuid], action === "delete" ? "pre-spot-delete" : "pre-spot-opacity", realBudget(), async (_uuid, before, name) => {
    supported(ctx, before);
    if (index === undefined) throw refused(`${action} needs index, from action "list".`);
    if (action === "delete" && args.confirm !== true) throw refused("delete needs confirm: true, after the user agreed to remove this spot.");
    if (action === "set_opacity" && opacity === undefined) throw refused("set_opacity needs opacity, 0-1.");
    const listed = (await ctx.deps.client.request("list_spots", { photo_uuid: uuid }, timeout)).spots;
    const [expect, spot] = [listed[index - 1], spotsOf(listed)[index - 1]];
    if (!expect || !spot) throw refused(`The photo has ${listed.length} spots; there is no spot ${index}.`);
    if (spot.id !== args.id) throw refused(args.id === undefined ? `${action} needs id, the spot's from action "list".` : `Spot ${index} is not the one with id ${args.id}: the spots changed since they were listed. List them again.`);
    const wanted = action === "delete" ? undefined : (opacity as number);
    if (wanted !== undefined && (spot.type !== OPACITY_SPOT_TYPE || spot.opacity === null)) {
      throw refused(`Spot ${index} is of type ${spot.type ?? "unknown"}; the opacity is set only on spots of type "${OPACITY_SPOT_TYPE}".`);
    }
    if (wanted !== undefined && spotsTook(listed, listed, index, wanted)) return { ...asItWas(uuid, before), spots: spotsOf(listed) };
    const r = await ctx.deps.client.request("edit_spot", { photo_uuid: uuid, snapshot_name: name, index, expect: unstamped([expect])[0]!, ...(wanted !== undefined ? { set: spotOpacity(wanted) } : {}) }, timeout);
    const { spots: after, ...answer } = r;
    // The stored list too: the controller can show a change that does not last (params\develop-panels.ts header). Its
    // order against the controller's is not known, so the spot is found there by its id.
    const stored = spotsOf(storedSpots(r.read_back));
    const same = stored.find((s) => s.id === spot.id);
    const kept = wanted === undefined ? !same && stored.length === storedSpots(before).length - 1 : same?.opacity != null && Math.abs(same.opacity - wanted) <= 0.001;
    const took = after !== undefined && spotsTook(listed, after, index, wanted) && kept;
    const out = await putBackUnless(ctx, before, (s) => unstamped(storedSpots(s)), answer, took ? null : `the ${action === "delete" ? "deletion" : "opacity"} of spot ${index} and only that`);
    // Lightroom's own list, whose indices and ids the next call takes; after anything else, list again.
    const decoded = { spots: { before: spotsOf(storedSpots(before)), after: spotsOf(storedSpots(out.read_back)) } };
    return { ...out, decoded, ...(after && (out.status === "applied" || out.status === "unchanged") ? { spots: spotsOf(after) } : {}) };
  });
}
