// The MCP definition of lr_audit_exports (GitHub issue #401, tools-export-check.ts).

import { z } from "zod";
import type { ToolDef } from "./defs-shared.js";
import { MIN_IN_SCENE } from "./export-odd.js";
import { PER_PAGE, auditExports } from "./tools-export-check.js";

const exportCheckArgs = z
  .object({
    scene_id: z.string().min(1).optional().describe("the `scene_id` of a finished lr_segment_scenes of the shoot: starts a check of its exported files"),
    folder: z.string().trim().min(1).optional().describe("with scene_id: only the exports inside this folder (default: each photo's newest export)"),
    audit_id: z.string().min(1).optional().describe("the `audit_id` of an earlier answer: goes on with that check, or shows another page of it"),
    page: z.number().int().min(1).optional().describe(`the sheet and list of ${PER_PAGE} odd files at a time, the oddest first (default 1)`),
  })
  .refine((a) => (a.scene_id === undefined) !== (a.audit_id === undefined), "give scene_id for a new check, or audit_id to go on with one")
  .refine((a) => a.folder === undefined || a.scene_id !== undefined, "folder belongs to a new check: give it with scene_id");

export const EXPORT_CHECK_DEFS: ToolDef[] = [
  {
    name: "lr_audit_exports",
    groups: ["files", "culling"],
    title: "Check the exported files of a shoot",
    description:
      "Check a shoot's exported files before they go to a client: measures each photo's newest exported file (JPEG, TIFF, PNG, AVIF) and lists those that stand out from the similar photos of their scene, or whose Exposure is far from that of the photos around them, each with a correction to propose. " +
      "Needs the scenes (lr_segment_scenes, its scene_id) and exports made by lr_export_photos with record: true. `badges`: EXP+ or EXP- (brighter or darker), CLIP (more blown highlights), SHAD (more crushed shadows), WB-WARM, WB-COOL, " +
      "WB-GRN, WB-MAG (warmer, cooler, greener, more magenta). The image shows each odd file, by its number `n`, with a similar one of its scene to its right. `exposure_set`: the photo's Exposure and its neighbors', where that is why. `settings`: Develop values estimated to bring the photo to those like it; `by_hand`: what " +
      "has no estimate; `no_fix`: why there is none (the photo was edited since the export, or the file was changed). It only measures: a dark suit, a white dress or a deliberate look stands out too, so show the user the sheet and let them choose. " +
      "Then lr_set_develop_settings with dry_run: true and `items`, export those photos again with record: true, and check again with the scene_id. " +
      `\`only_exposure_checked\`: files with too few similar photos in their scene to judge the picture by; tell the user to look at those. Say what \`not_checked\` counts: not_exported (no record), replaced (another photo's file has that name now), other_format, missing, unreadable, scene_too_small (under ${MIN_IN_SCENE} files), nothing_to_compare (too few similar photos, and its export's Exposure is not known: export it again). ` +
      "Many files take several calls of about 30 seconds: while `complete` is false, call again with audit_id. Kept 4 hours after the last use. Not while a session is open. Changes nothing.",
    schema: exportCheckArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof exportCheckArgs>) => auditExports(ctx, a), args as z.infer<typeof exportCheckArgs>),
  },
];
