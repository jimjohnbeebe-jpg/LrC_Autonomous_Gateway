// lr_edit_keyword (GitHub issue #376; KeywordMove.lua): moves a keyword in the tree and sets its Include on Export flag.
// It writes the catalog, so it runs between sessions, in the session queue, as the other keyword tools do (tools-keywords.ts).

import type { CommandResult } from "../bridge/index.js";
import { keywordKey, normalizeKeyword } from "../library/index.js";
import { UNANSWERED, WRITE_TIMEOUT_MS, mayHaveLanded } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type EditKeywordArgs = { path: string; move_to?: string | undefined; create_parents?: boolean | undefined; include_on_export?: boolean | undefined };
type Edited = CommandResult<"edit_keyword">;

const TOP = "/";
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("|")));
const leafOf = (path: string): string => path.slice(path.lastIndexOf("|") + 1);

/** What the read-back shows Lightroom did not take, or null. `parent`: "" for the top level, undefined for no move. */
function notTaken(r: Edited, parent: string | undefined, flag: boolean | undefined): string | null {
  if (r.write_error !== undefined) return r.write_error;
  if (r.after === undefined) return `the keyword could not be read back (${r.after_error ?? "no answer"})`;
  const leaf = leafOf(r.before.path);
  const want = parent === undefined ? r.before.path : parent === "" ? leaf : `${parent}|${leaf}`;
  if (keywordKey(r.after.path) !== keywordKey(want)) return `Lightroom read back ${r.after.path}, not ${want}`;
  if (flag !== undefined && r.after.include_on_export !== flag) return `Lightroom read back include_on_export ${r.after.include_on_export}`;
  return null;
}

function undoOf(before: Edited["before"], after: Edited["before"]): string | null {
  const parts = [
    ...(before.path !== after.path ? [`move_to ${JSON.stringify(parentOf(before.path) || TOP)}`] : []),
    ...(before.include_on_export !== after.include_on_export ? [`include_on_export ${before.include_on_export}`] : []),
  ];
  return parts.length === 0 ? null : `To put it back, call lr_edit_keyword with path ${JSON.stringify(after.path)} and ${parts.join(" and ")}.`;
}

export async function editKeyword(ctx: ToolContext, args: EditKeywordArgs): Promise<ToolOutput> {
  return run(ctx, "lr_edit_keyword", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_edit_keyword", async () => {
      const path = normalizeKeyword(args.path);
      // An empty move_to is one a client filled in (issue #155), so it moves nothing.
      const parent = args.move_to === TOP ? "" : args.move_to ? normalizeKeyword(args.move_to) : undefined;
      const flag = args.include_on_export;
      const payload = {
        path,
        ...(parent !== undefined ? { parent_path: parent } : {}),
        ...(parent !== undefined && args.create_parents === true ? { create_parents: true } : {}),
        ...(flag !== undefined ? { include_on_export: flag } : {}),
      };
      let r: Edited;
      try {
        r = await ctx.deps.client.request("edit_keyword", payload, { timeoutMs: WRITE_TIMEOUT_MS });
      } catch (err) {
        const e = toToolError(err);
        if (!UNANSWERED.has(e.code) || !mayHaveLanded(err)) throw err;
        throw new ToolError(e.code, `${e.message} Lightroom may still change ${path}: look with lr_list_keywords (details: true) before you try again.`, e.recoverable, { maybe_written: true });
      }
      const made = r.created.length > 0 ? { created_note: "These keywords stay in the Keyword List, also after an undo; only the user can delete them, in Lightroom." } : {};
      const why = notTaken(r, parent, flag);
      const undo = r.after === undefined ? null : undoOf(r.before, r.after);
      const more = { created: r.created, ...(undo !== null ? { undo } : {}) };
      if (why !== null || r.after === undefined) {
        throw new ToolError("KEYWORD_NOT_CHANGED", `${r.before.path} was not changed as asked: ${why}. \`before\` and \`after\` say what it was and is.`, false, { before: r.before, after: r.after ?? null, ...more, ...made });
      }
      const { created, ...rest } = more;
      const json = { changed: undo !== null, before: r.before, after: r.after, ...(created.length > 0 ? { created } : {}), ...made, ...rest };
      return { json, log: { before: r.before, after: r.after, created } };
    });
  });
}
