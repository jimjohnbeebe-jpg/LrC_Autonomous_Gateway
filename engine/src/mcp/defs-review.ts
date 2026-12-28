// The definition of lr_review_renders (issue #407; tools-session.ts, session\review.ts).

import { z } from "zod";
import { MAX_REVIEW } from "../session/index.js";
import { box, sessionId, target, type ToolDef } from "./defs-shared.js";

const reviewArgs = z.object({
  session_id: sessionId.optional().describe("the open session, or the last one (default)"),
  target: target.describe("Variants mode: the copy to look at (default: the one last worked on)"),
  versions: z
    .array(z.object({ target: target.describe("Variants mode: this version's copy, to compare copies"), pass: z.union([z.number().int().min(0), z.enum(["original", "latest"])]).describe('a pass number, "original" (before pass 0) or "latest"') }))
    .min(1)
    .max(MAX_REVIEW)
    .optional()
    .describe(`up to ${MAX_REVIEW} versions, in the order to show them. Default: the original and every pass, thinned to ${MAX_REVIEW} when there are more`),
  region: box.optional().describe("cut the same part out of every version, to compare detail: a box in 0-1 of the photo as it is now, {x, y, w, h}; it is found again in versions from before a crop"),
});

export const REVIEW_DEFS: ToolDef[] = [
  {
    name: "lr_review_renders",
    groups: ["develop", "masks"],
    title: "Look back through an edit",
    description:
      "Show versions of an edit side by side in one numbered image: the original and any passes, of the open session or of the last one after it ended. " +
      "Use it when the user asks how the edit went, which pass was best, or to go back to an earlier look. The pictures are the ones each pass was judged on, " +
      "kept in the engine's memory until the next session begins: Lightroom is not touched and no pass is used. `versions` gives each number's pass, " +
      "rationale and metrics; a pass that was undone or a changed crop is marked, and `missing` names what cannot be shown. " +
      "To go back or combine, call lr_step with `from_passes`.",
    schema: reviewArgs,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    run: (tools, args) => tools.reviewRenders(args as z.infer<typeof reviewArgs>),
  },
];
