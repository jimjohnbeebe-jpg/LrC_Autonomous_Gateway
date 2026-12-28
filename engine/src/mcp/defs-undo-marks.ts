// The MCP definition of lr_undo_marks (GitHub issue #418, tools-undo-marks.ts).

import { z } from "zod";
import type { ToolDef } from "./defs-shared.js";
import { undoMarks } from "./tools-undo-marks.js";

const undoArgs = z.object({
  operation_ids: z.array(z.string().min(1)).min(1).max(100).describe("the `operation_id` of each call to take back (from its answer, or lr_get_write_status); a cull written in several calls is undone in one"),
  uuids: z.array(z.string().min(1)).min(1).max(500).optional().describe("only these photos; omitted, every photo of the calls"),
});

export const UNDO_MARK_DEFS: ToolDef[] = [
  {
    name: "lr_undo_marks",
    groups: ["library", "culling"],
    title: "Take back ratings, flags and labels",
    description:
      "Take back the ratings, flags and colour labels that calls of lr_set_rating, lr_set_flag or lr_set_color_label wrote, and nothing the user changed since. `photos` went back; `kept` hold another value now " +
      "(`current`, against the `left` of the call), which is the user's or a later call's; `unknown` are photos whose earlier value is not known, because Lightroom never answered: tell the user. Works after a restart, " +
      "for the calls lr_get_write_status still lists, and only in the catalog they were made in (WRONG_CATALOG). When `not_yet` is there, call again with the same arguments: it goes on with the photos that are left (`done_before`: those the earlier calls went through). The undo has an `operation_id` of its own: " +
      "undoing that puts the marks on again. Use this, not lr_undo_last_step, for marks. Call it when the user asks to undo a cull or a batch of marks. Not while a session is open.",
    schema: undoArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof undoArgs>) => undoMarks(ctx, a), args as z.infer<typeof undoArgs>),
  },
];
