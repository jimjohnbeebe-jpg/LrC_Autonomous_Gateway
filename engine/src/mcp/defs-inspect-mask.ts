// The MCP definition of lr_inspect_mask (GitHub issue #400; tools-inspect-mask.ts).

import { z } from "zod";
import { uuid } from "./defs-develop.js";
import type { ToolDef } from "./defs-shared.js";
import { inspectMask, type InspectMaskArgs } from "./tools-inspect-mask.js";

const inspectArgs = z.object({
  uuid,
  mask_id: z.string().min(1).optional().describe("the mask to look at (an id from lr_list_masks or lr_create_mask); left out, the photo's only mask, or a refusal that lists the masks"),
  check_edge: z.boolean().optional().describe("also compare the mask's edge with the photo's, for halos and spill (default true; false saves a render)"),
});

export const INSPECT_MASK_DEFS: ToolDef[] = [
  {
    name: "lr_inspect_mask",
    groups: ["masks"],
    title: "See a mask's real shape",
    description:
      "Show the real shape of one mask, feather and AI masks included: the mask in black and white beside the photo with the mask in red, as Lightroom's own overlay does. " +
      "It is measured, not drawn: on a temporary virtual copy \"AVG xray …\" the exposure is moved with this mask alone and rendered, and the copy is removed again before the call answers; the photo is only read. " +
      "`empty`: the mask selects nothing (null: it may lie where the photo is too dark or too bright to measure). `shape`: the % of the picture it covers, at full strength and softly, and its box (0-1 of the preview); `unsure_pct` was too dark or too bright to measure and is filled in from around it. " +
      "`edge` compares a sharp mask edge with the photo's own: halo (a rim of the subject keeps its old look; yellow boxes) and spill (the edit reaches past the edge; cyan boxes), each with its share of the edge, width, how visible it is " +
      "(an L*a*b* difference). `verdict` names only those one can see at a normal look (`noticeable`), with `fixes`; \"clean to the eye\" means that something was measured but is too thin and faint to see: do not call it a fault. A soft edge, or one where the photo has no edge, is not checked and says so. " +
      "Use it between sessions, after a mask pass whose edge matters or when a mask seems to do nothing. If `left_behind` is in the result, tell the user first. " +
      "Lightroom shows the Library grid meanwhile, then its view is put back (`selection_restored`). Refused below Lightroom Classic 14.3, while a session is open, and for an AI mask without a result. " +
      "Shapes of people, subject, background, object and depth masks on a copy are [unverified].",
    schema: inspectArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: InspectMaskArgs) => inspectMask(ctx, a), args as InspectMaskArgs),
  },
];
