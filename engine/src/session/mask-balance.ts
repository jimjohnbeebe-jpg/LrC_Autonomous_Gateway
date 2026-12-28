// lr_balance_mask (issue #426, "Mask balance"): one mask at several Amounts on one sheet, so that its strength is
// picked by eye; lr_edit_mask `amount` then sets the pick. No pass, as lr_probe is none: each Amount is written into
// the mask table, rendered and measured, and the table is written back at the end, also after a failure. Before each
// write the photo's masks are read again: when they are no longer what this call wrote, the user changed them in
// Lightroom, and nothing more is written. After an Abort the pre-session snapshot puts the photo back (hud-actions.ts).
// The photo itself is used, not a copy, since only Sky and Subject masks are known to survive one
// [handle: docs\reports\phase11\MASK-COPY-324.md].

import { ToolError, toToolError } from "../mcp/errors.js";
import { deltaMetrics } from "../metrics/index.js";
import { amountPct, applyOp, readTable, summarize, type Correction } from "../params/index.js";
import { contactSheet } from "../preview/index.js";
import { clipBreach, regionDrift } from "./guardrail.js";
import { brief, failed, fresh, ms, readSdk, render, saveLog, writeTable } from "./io.js";
import { maskTarget, masksChanged, refuseUncaptured, sameTable } from "./masks.js";
import { labBaselines } from "./regions.js";
import { focus } from "./targets.js";
import type { BalanceMaskArgs, Rendered, Session, SessionContext, SessionOutput, Target } from "./types.js";

export const DEFAULT_AMOUNTS: readonly number[] = [0, 50, 100, 150];
/** With the current Amount, at most six cells: more would be too small to judge on one sheet [inference]. */
export const MAX_AMOUNTS = 5;

type Work = { ctx: SessionContext; s: Session; t: Target; before: Correction[]; prefix: string; historyNames: string[]; /** The table this call wrote last, while it may still be on the photo. */ left: Correction[] | null };

/** The photo's table is still the one this call left; otherwise nothing more is written. */
async function stillOurs(w: Work): Promise<boolean> {
  return sameTable(readTable((await readSdk(w.ctx, w.s, w.t)).sdk), w.left ?? w.before);
}

async function showAt(w: Work, maskId: string, amount: number): Promise<Rendered> {
  if (!(await stillOurs(w))) {
    w.left = null;
    throw masksChanged(w.s);
  }
  const { entries } = applyOp(w.before, { op: "edit", mask_id: maskId, amount });
  const name = `${w.prefix} ${amount} %`;
  w.left = entries; // before the write: a failed one may still have changed the photo
  const sdk = await writeTable(w.ctx, w.s, w.t, entries, name, false).catch(async (err: unknown) => {
    // Lightroom made something else of the table: that is what recover() may write over.
    if (toToolError(err).code === "WRITE_NOT_TAKEN") w.left = readTable((await readSdk(w.ctx, w.s, w.t)).sdk);
    throw err;
  });
  w.historyNames.push(name);
  w.left = readTable(sdk);
  return render(w.ctx, w.s, w.t, w.ctx.deps.map.fromSdk(sdk), { keep: false });
}

async function putBack(w: Work): Promise<void> {
  if (!w.left) return;
  if (!(await stillOurs(w))) throw masksChanged(w.s);
  const name = `${w.prefix} revert`;
  await writeTable(w.ctx, w.s, w.t, w.before, name, false, true); // an original gone offline meanwhile does not stop it (Greptile, PR #436)
  w.historyNames.push(name);
  w.left = null;
}

/** After a failure: the masks as they were, unless the user has changed them since. A second failure goes on the log and is returned. */
async function recover(w: Work): Promise<ToolError | null> {
  if (w.s.abort || !w.left) return null;
  try {
    // A write that failed half-way left either table on the photo: put back in both cases, leave any other alone.
    const now = readTable((await readSdk(w.ctx, w.s, w.t)).sdk);
    if (!sameTable(now, w.before)) await putBack(w);
    return null;
  } catch (err) {
    const error = toToolError(err);
    w.s.log.failures.push({ at: w.ctx.now().toISOString(), stage: "mask balance (put back)", error: error.body() });
    saveLog(w.s);
    return error;
  }
}

/** `err` with what a failed put-back leaves on the photo and how to mend it (Greptile, PR #463). */
function notPutBack(w: Work, err: unknown, undo: ToolError, mask: { id: string; name: string }, amount: number): ToolError {
  const e = toToolError(err, w.ctx.deps.client.hello());
  const details = typeof e.details === "object" && e.details !== null ? e.details : {};
  return new ToolError(e.code, `${e.message} Putting the mask back failed too (${undo.message}), so "${mask.name}" may still be at an Amount this call tried. Once Lightroom answers, look with lr_list_masks and set it back with lr_edit_mask mask_id "${mask.id}", amount ${amount}.`, e.recoverable, { ...details, mask_put_back: false, mask_id: mask.id, amount_before: amount, put_back_error: undo.body() });
}

export async function balanceMask(ctx: SessionContext, s: Session, args: BalanceMaskArgs): Promise<SessionOutput> {
  const started = performance.now();
  const t = maskTarget(ctx, s, args.target, false);
  s.work = { target: t, pass: null, note: "Trying a mask at several strengths" };
  await focus(ctx, s, t);
  const first = await readSdk(ctx, s, t);
  const before = readTable(first.sdk);
  applyOp(before, { op: "edit", mask_id: args.mask_id, amount: 100 }); // MASK_NOT_FOUND, before anything is written
  refuseUncaptured(s, before, { op: "edit", mask_id: args.mask_id, amount: 100 });
  const entry = before.find((e) => summarize(e).id === args.mask_id) as Correction;
  const mask = summarize(entry);
  if (!mask.active) throw new ToolError("INVALID_ARGUMENTS", `The mask "${mask.name}" is hidden, so every Amount looks the same: show it first (lr_edit_mask active: true). Nothing was written.`, false, { session_id: s.id });
  const current = amountPct(entry);
  const amounts = [...new Set([...(args.amounts ?? DEFAULT_AMOUNTS), current])].sort((a, b) => a - b);
  const w: Work = { ctx, s, t, before, prefix: `AVG ${s.short}${t.id === "master" ? "" : ` ${t.id}`} mask balance`, historyNames: [], left: null };
  const shown: Array<{ amount: number; rendered: Rendered }> = [];
  let base: Rendered;
  try {
    base = (await fresh(ctx, s, t, first.view)).last;
    for (const amount of amounts) shown.push({ amount, rendered: amount === current ? base : await showAt(w, args.mask_id, amount) });
    await putBack(w);
  } catch (err) {
    const undo = await recover(w);
    throw failed(ctx, s, "mask balance", undo ? notPutBack(w, err, undo, { id: args.mask_id, name: mask.name }, current) : err);
  }
  const label = (a: number): string => `${a} %${a === current ? " (now)" : ""}`;
  const sheet = await contactSheet(shown.map((x) => ({ image: x.rendered.jpeg, label: label(x.amount) })), { longEdge: s.longEdge, quality: s.quality });
  const rows = shown.map(({ amount, rendered }) => {
    const over = amount === current ? null : (clipBreach(s, base.metrics, rendered.metrics)?.reason ?? regionDrift(s, t, rendered.metrics));
    return { amount, ...(amount === current ? { current: true } : {}), metrics: brief(rendered.metrics), delta_metrics: deltaMetrics(base.metrics, rendered.metrics, labBaselines(s, t)), ...(over ? { over_limit: over } : {}) };
  });
  return {
    json: {
      ok: true, session_id: s.id, target: t.id, pass: `${t.passes}/${s.maxPasses}`, pass_used: false, mask, amounts: rows, history_names: w.historyNames,
      note: "The mask is back at its Amount from before this call. Set the pick with lr_edit_mask amount.", timings: { total_ms: ms(started) },
    },
    image: sheet.jpeg,
    log: { session_id: s.id, mask_id: args.mask_id, amounts, history_names: w.historyNames },
  };
}
