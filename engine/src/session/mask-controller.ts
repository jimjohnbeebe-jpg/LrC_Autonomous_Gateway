// A mask pass that goes through LrDevelopController (GitHub issue #217 row 3 and the Point Color fix): lr_edit_mask
// curves and point_colors, which the mask table does not carry [handle: %TEMP%\LrC-AVG\masks-verify\
// mask_verify_2026-10-28T11-59-26-227Z.json steps point_color and curve_capture]. masks.ts maskPass runs it in place of
// applyPlan: the plugin's mask_controller (plugin\LrC-AVG.lrplugin\MaskControl.lua) selects the mask on the photo open
// in Develop, writes, confirms each value through getValue and puts back what it wrote when one fails; then the photo is
// read and rendered, and a clipping or region breach is undone by a second mask_controller writing the values read
// before, refused (and reported unmet) when Lightroom no longer holds what the pass wrote (the mask-table undo's check,
// masks.ts maskPass): the undo would erase a change made in Lightroom meanwhile. Lightroom names the History steps of
// these writes itself, so `history_names` stays empty [inference: setValue and the swatch calls take no name,
// LrDevelopController.html]. lr_list_masks `live_mask_id` reads the same
// values without writing. Color grading (issue #349, params\mask-grading.ts) goes the same way, for lr_edit_mask and,
// after the table write, for lr_create_mask (gradeNewMask). In Lightroom [unverified] until `npm run masks:parity` (docs\reports\phase11\MASK-CONTROLLER.md)
// and, for grading, `npm run maskgrade:check` (MASK-GRADE-349.md).

import { isDeepStrictEqual } from "node:util";
import { pluginVersionAtLeast, type BridgeClient, type CommandPayloads } from "../bridge/index.js";
import type { GuardrailAction } from "../log/index.js";
import { ToolError, toToolError } from "../mcp/errors.js";
import { summarize as metricsOf } from "../metrics/index.js";
import { CONTROLLER_PARAMS, GRADE_PARAMS, controllerEdit, correctionIds, readTable, curveRestore, curveWrites, curvesOf, gradeRestore, gradeValues, gradingOf, swatchRequest, swatchRestore, swatchesOf, type EditOp, type Grading, type MaskOp } from "../params/index.js";
import { clipBreach, regionDrift, type Breach } from "./guardrail.js";
import { bridge, checkAbort, readSdk, render, writeTable } from "./io.js";
import type { Done } from "./mask-result.js";
import { WRITE_TIMEOUT_MS } from "./timeouts.js";
import type { Rendered, Session, SessionContext, Target } from "./types.js";

/** The plugin with mask_controller (MaskControl.lua). */
export const CONTROLLER_PLUGIN = "1.7.0";

type Values = Record<string, unknown>;
type Payload = Omit<CommandPayloads["mask_controller"], "target_uuid">;

/** A mask's curves (pairs), Point Color swatches and color grading (the tools' names) as Lightroom's Develop module gives them. */
export const liveState = (values: Values) => {
  const grading = gradingOf(values);
  return { curves: curvesOf(values), point_colors: swatchesOf(values), ...(grading ? { grading } : {}) };
};

/** A plugin that ignores `values` does not name them in `written`: those asked for that the mask did not already hold. */
const ignored = (r: Reply, values: Record<string, number>): boolean =>
  Object.entries(values).some(([p, v]) => !r.written.includes(p) && !(typeof r.before[p] === "number" && Math.abs((r.before[p] as number) - v) <= 0.5));

/** Refuses, before anything is sent, a controller write this plugin or this Lightroom cannot make. */
export function checkControllerOp(ctx: SessionContext, op: MaskOp): void {
  const grading = op.op !== "delete" && op.grading !== undefined;
  if (!grading && !controllerEdit(op)) return;
  checkControllerPlugin(ctx);
  const lrc = ctx.deps.client.hello()?.lrc_version;
  if (grading && lrc !== undefined && Number.parseInt(lrc, 10) < 16) {
    throw new ToolError("FEATURE_UNAVAILABLE", `Color grading in a mask needs Lightroom Classic 16 or later; this is ${lrc}. Nothing was written and the pass is not used.`, false);
  }
}

export function checkControllerPlugin(ctx: SessionContext): void {
  const version = ctx.deps.client.hello()?.plugin_version;
  if (version === undefined || pluginVersionAtLeast(version, CONTROLLER_PLUGIN)) return;
  throw new ToolError("PLUGIN_TOO_OLD", `Mask curves and Point Color need the LrC-AVG plugin ${CONTROLLER_PLUGIN} or later (color grading in a mask: the plugin that comes with this engine); Lightroom runs ${version}. Nothing was written and the pass is not used. Restart Lightroom so it loads the current plugin.`, false);
}

const probe = (client: BridgeClient, payload: Payload) => client.request("mask_controller", { target_uuid: "probe", ...payload });

/**
 * Whether the loaded plugin reads `values`, asked without writing: it refuses one that is not a number, while an older
 * plugin ignores the field and finds nothing to do (MaskControl.lua paramsOf; both answer before anything else there).
 */
export async function pluginTakesValues(client: BridgeClient): Promise<boolean> {
  try {
    await probe(client, { mask_id: "probe", values: { [GRADE_PARAMS[0] as string]: "probe" as unknown as number } });
  } catch (err) {
    const { message } = toToolError(err);
    if (message.includes("finite number")) return true;
    if (!message.includes("name at least one")) throw err;
  }
  return false;
}

/**
 * Before lr_create_mask writes a mask it is to grade: refuses when the plugin cannot grade or Lightroom is not in
 * Develop. The second probe names no real photo, so the plugin answers not_in_develop or refuses the target, and
 * selects and writes nothing (MaskControl.lua run). [handle: tests\mask-grading.test.ts; in Lightroom [unverified]]
 */
export async function checkGradeReady(ctx: SessionContext): Promise<void> {
  if (!(await pluginTakesValues(ctx.deps.client))) {
    throw new ToolError("PLUGIN_TOO_OLD", "Color grading in a mask needs the LrC-AVG plugin that comes with this engine; Lightroom runs an older one. Nothing was written and the pass is not used. Restart Lightroom so it loads the current plugin.", false);
  }
  try {
    await probe(ctx.deps.client, { mask_id: "probe", read: GRADE_PARAMS });
  } catch (err) {
    const e = toToolError(err);
    if (e.code === "NOT_IN_DEVELOP") throw new ToolError(e.code, `${e.message}. Nothing was written and the pass is not used.`, true);
  }
}

function send(ctx: SessionContext, s: Session, t: Target, payload: Payload) {
  checkAbort(s);
  return bridge(s, t, () => ctx.deps.client.request("mask_controller", { target_uuid: t.uuid, ...payload, read: CONTROLLER_PARAMS }, { timeoutMs: WRITE_TIMEOUT_MS }));
}

type Reply = Awaited<ReturnType<typeof send>>;

/** What undoes a reply's writes, with what they left, for the plugin to check before it writes (MaskControl.lua `expect`). */
function undoOf(maskId: string, r: Reply, swatched: boolean): Payload {
  const curves = curveRestore(r.before, r.written);
  const values = gradeRestore(r.before, r.written);
  const swatches = swatched ? swatchRestore(r.before) : null;
  const params = [...curves.map((c) => c.param), ...Object.keys(values), ...(swatches ? [swatches.param] : [])];
  const expect = Object.fromEntries(params.filter((p) => r.after[p] != null).map((p) => [p, r.after[p]]));
  return { mask_id: maskId, curves, ...(Object.keys(values).length > 0 ? { values } : {}), ...(swatches ? { swatches } : {}), expect };
}

/** One write. A plugin without `values` is answered as outdated, after what it did write is taken back. */
async function write(ctx: SessionContext, s: Session, t: Target, payload: Payload): Promise<Reply> {
  const r = await send(ctx, s, t, payload);
  if (!payload.values || !ignored(r, payload.values)) return r;
  let left = "Nothing was written";
  if (r.written.length > 0) {
    try {
      await send(ctx, s, t, undoOf(payload.mask_id, r, payload.swatches !== undefined));
      left = "What it did write was put back";
    } catch (err) {
      left = `What it did write (${r.written.join(", ")}) could not be put back (${toToolError(err).message})`;
    }
  }
  throw new ToolError("PLUGIN_TOO_OLD", `Color grading in a mask needs a newer LrC-AVG plugin than Lightroom runs: it ignored the grading. ${left}, and the pass is not used. Restart Lightroom so it loads the current plugin.`, false);
}

/**
 * lr_create_mask grading, on the mask just made. On a failure that mask alone is taken out, from a fresh read of the
 * table (a mask made or changed in Lightroom meanwhile stays), as History step `undoName`; then the error goes on.
 */
export async function gradeNewMask(ctx: SessionContext, s: Session, t: Target, maskId: string, grading: Grading, undoName: string) {
  try {
    const r = await write(ctx, s, t, { mask_id: maskId, values: gradeValues(grading) });
    return { ...liveState(r.after), settled: r.settled };
  } catch (err) {
    const e = toToolError(err);
    if (e.code === "SESSION_ENDED") throw err;
    let outcome = `The new mask was taken out again ("${undoName}") and the pass is not used.`;
    try {
      const kept = readTable((await readSdk(ctx, s, t)).sdk).filter((c) => correctionIds([c])[0] !== maskId);
      await writeTable(ctx, s, t, kept, undoName, true);
    } catch (second) {
      outcome = `Taking the new mask out again failed too (${toToolError(second).message}), so it is still on the photo.`;
    }
    throw new ToolError(e.code, `${e.message} ${outcome}`, e.recoverable, e.details);
  }
}

/** lr_list_masks live_mask_id: that mask's values, read on the photo open in Develop; nothing written. */
export async function readLive(ctx: SessionContext, s: Session, t: Target, maskId: string) {
  checkControllerPlugin(ctx);
  const r = await send(ctx, s, t, { mask_id: maskId });
  return { mask_id: maskId, ...liveState(r.after) };
}

/** Write `op`'s curves, grading and swatch change, render, and undo them when the render breaches a limit. */
export async function applyController(ctx: SessionContext, s: Session, t: Target, op: EditOp, baseline: Rendered): Promise<Done> {
  const r = await write(ctx, s, t, { mask_id: op.mask_id, ...(op.curves ? { curves: curveWrites(op.curves) } : {}), ...(op.grading ? { values: gradeValues(op.grading) } : {}), ...(op.point_colors ? { swatches: swatchRequest(op.point_colors) } : {}) });
  if (r.written.length === 0 || isDeepStrictEqual(r.before, r.after)) {
    throw new ToolError("NO_CHANGE", "Nothing was written: the mask's curves, Point Color and color grading already are as asked. The pass is not used.", false, { session_id: s.id });
  }
  let { sdk, view } = await readSdk(ctx, s, t);
  let rendered = await render(ctx, s, t, view);
  const drift = regionDrift(s, t, rendered.metrics);
  const breach: Breach | null = clipBreach(s, baseline.metrics, rendered.metrics) ?? (drift ? { limit: "region", reason: drift } : null);
  const actions: GuardrailAction[] = [];
  let live = r.after;
  if (breach) {
    try {
      const back = await send(ctx, s, t, undoOf(op.mask_id, r, op.point_colors !== undefined));
      ({ sdk, view } = await readSdk(ctx, s, t));
      rendered = await render(ctx, s, t, view);
      live = back.after;
      actions.push({ kind: "reverted", limit: breach.limit, reason: breach.reason, history_name: null, changes: {}, metrics_after: metricsOf(rendered.metrics) });
    } catch (err) {
      const e = toToolError(err);
      // The plugin's refusals before it writes: the undo did not happen and the pass's change stays, so the pass is reported, not lost.
      if (!["WRITE_NOT_TAKEN", "INVALID_ARGUMENTS", "FEATURE_UNAVAILABLE", "NOT_IN_DEVELOP", "TARGET_MISMATCH", "MASK_NOT_FOUND"].includes(e.code)) throw err;
      actions.push({ kind: "unmet", limit: breach.limit, reason: `${breach.reason}; the undo through Lightroom's Develop module did not take (${e.message}), so the mask change stays`, history_name: null, changes: {}, metrics_after: metricsOf(rendered.metrics) });
    }
  }
  const undone = actions.some((a) => a.kind === "reverted") ? breach : null;
  return { sdk, view, rendered, actions, historyNames: [], id: op.mask_id, ai: null, undone, controller: { ...liveState(live), settled: r.settled } };
}
