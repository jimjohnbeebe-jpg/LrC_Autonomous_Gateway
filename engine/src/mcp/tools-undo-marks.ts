// lr_undo_marks (GitHub issue #418): takes back the ratings, flags and colour labels of one or more calls, and nothing the
// user changed since. The values come from the write journal (log\write-journal.ts); the plugin compares each with what the
// photo holds inside its write gate (plugin\LrC-AVG.lrplugin\MarksUndo.lua). Lightroom's own undo is one line of steps
// and cannot do that. The undo is itself in the journal, so undoing its operation_id puts the marks on again.

import type { CommandResult } from "../bridge/index.js";
import { CALL_BUDGET_MS, flagName } from "../library/index.js";
import type { JournalOperation } from "../log/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";
import { sameCatalog } from "./own-marks.js";
import { eachInBudget, type Budget } from "./tools-files.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";
import { goneThrough, planUndo } from "./undo-marks-plan.js";

export type UndoMarksArgs = { operation_ids: string[]; uuids?: string[] | undefined };
type Row = CommandResult<"undo_marks">["marks"][number];

/** A mark's value as the tools name it; a custom label by its text. */
const shown = (field: Row["field"], value: number | string | undefined, text: string | undefined): unknown =>
  field === "flag" && typeof value === "number" ? flagName(value) : field === "label" && value === "white" && text ? text : (value ?? null);

/** The journal's calls with these ids, oldest first, or why they cannot be undone. */
function callsToUndo(ctx: ToolContext, args: UndoMarksArgs): { operations: JournalOperation[]; catalog: string; before: ReturnType<typeof goneThrough> } {
  const { journal } = ctx.deps;
  if (!journal) throw new ToolError("INTERNAL_ERROR", "This engine was started without a write journal.", false);
  const ids = args.operation_ids;
  const wanted = new Set(ids);
  const all = journal.read();
  const operations = all.filter((o) => wanted.has(o.op));
  const missing = ids.filter((id) => !operations.some((o) => o.op === id));
  if (missing.length > 0) throw new ToolError("UNKNOWN_OPERATION", `Not kept: ${missing.join(", ")}. Nothing was changed. Only the latest calls are kept; lr_get_write_status lists them.`, false);
  const going = operations.find((o) => journal.running.has(o.op));
  if (going) throw new ToolError("OPERATION_RUNNING", `${going.tool} ${going.op} is still running. Nothing was changed; call again when it has ended.`, true);
  const other = operations.find((o) => !/^lr_(set_(rating|flag|color_label)|undo_marks)$/.test(o.tool));
  if (other) throw new ToolError("NOT_A_MARK_OPERATION", `${other.op} is a call of ${other.tool}. lr_undo_marks takes back ratings, flags and colour labels only. Nothing was changed.`, false);
  const catalog = operations[0]?.catalog;
  if (catalog === undefined || operations.some((o) => !sameCatalog(o.catalog, catalog))) {
    throw new ToolError("UNDO_NOT_POSSIBLE", catalog === undefined ? "These calls were made by a version of LrC-AVG that did not keep the values before. Nothing was changed." : "These calls were made in different catalogs: undo each catalog's on its own. Nothing was changed.", false);
  }
  const open = ctx.deps.client.hello()?.catalog_path;
  if (open !== undefined && !sameCatalog(open, catalog)) throw new ToolError("WRONG_CATALOG", `These marks were made in ${catalog}, and the catalog open in Lightroom is ${open}. Nothing was changed.`, false);
  return { operations, catalog, before: goneThrough(all, args) };
}

export function undoMarks(ctx: ToolContext, args: UndoMarksArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_undo_marks", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_undo_marks", async () => {
      const { operations, catalog, before } = callsToUndo(ctx, args);
      const plan = planUndo(operations, args.uuids ? new Set(args.uuids) : undefined);
      // A call that goes on after a time limit starts where it stopped; the photos that failed come last.
      const todo = [...plan.photos.keys()].filter((uuid) => !before.done.has(uuid)).sort((a, b) => Number(before.failed.has(a)) - Number(before.failed.has(b)));
      const doneBefore = plan.photos.size - todo.length;
      const photos: Array<Record<string, unknown>> = [];
      const kept: Array<Record<string, unknown>> = [];
      let already = 0;
      let forAll: ToolError | undefined;
      const { failed, left } = await eachInBudget(todo, budget, () => photos, async (uuid) => {
        const marks = plan.photos.get(uuid) ?? [];
        if (forAll) throw forAll;
        const r = await ctx.deps.client.request("undo_marks", { photo_uuid: uuid, catalog, marks }, { timeoutMs: WRITE_TIMEOUT_MS }).catch((err: unknown) => {
          const e = toToolError(err, ctx.deps.client.hello());
          if (e.code === "FEATURE_UNAVAILABLE" || e.code === "WRONG_CATALOG") forAll = e; // the same for every photo
          throw err;
        });
        const [filename, back] = [r.filename ?? null, [] as Array<Record<string, unknown>>];
        const wrong: string[] = [];
        for (const [i, m] of r.marks.entries()) {
          const [was, now] = [shown(m.field, m.before, m.before_text), shown(m.field, m.after, m.after_text)];
          const want = marks[i];
          if (m.status === "already") already += 1;
          else if (m.status === "changed_since") kept.push({ uuid, filename, field: m.field, current: was, left: shown(m.field, want?.left, want?.left_text) });
          else if (m.after !== want?.to || (want?.to_text !== undefined && m.after_text !== want.to_text)) wrong.push(`${m.field}: wanted ${String(shown(m.field, want?.to, want?.to_text))}, Lightroom reads ${String(now)}`);
          else back.push({ field: m.field, from: was, to: now });
        }
        if (back.length > 0) photos.push({ uuid, filename, marks: back });
        if (wrong.length > 0) throw new ToolError(r.write_error !== undefined ? "WRITE_FAILED" : "MARK_NOT_RESTORED", [...wrong, r.write_error ?? r.after_error ?? ""].filter(Boolean).join("; "), true);
      });
      if (forAll && photos.length === 0 && kept.length === 0) throw forAll;
      const json = {
        undone: operations.map((o) => o.op),
        photos,
        kept,
        already_back: already,
        ...(doneBefore > 0 ? { done_before: doneBefore } : {}),
        unknown: plan.unknown,
        failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
        ...(left.length > 0 ? { not_yet: left, next: `Time is up for this call: call again with the same operation_ids and uuids (${left.length} photos are left; it goes on from there).` } : {}),
      };
      return { json, log: { undone: operations.length, restored: photos.length, kept: kept.length, unknown: plan.unknown.length, failed: failed.length, not_yet: left.length } };
    });
  });
}
