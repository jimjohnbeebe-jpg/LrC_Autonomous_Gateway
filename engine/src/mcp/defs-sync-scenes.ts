// The MCP definition of lr_sync_scenes (GitHub issue #401, tools-sync-scenes.ts).

import { z } from "zod";
import { MASK_GROUPS } from "../sync/index.js";
import type { ToolDef } from "./defs-shared.js";
import { MAX_EV } from "./scene-ramp.js";
import { MAX_SCENE_PHOTOS } from "./tools-scenes.js";
import { syncScenes } from "./tools-sync-scenes.js";

const uuid = z.string().min(1);
const PLANNING = ["scenes", "one_scene", "parameter_mask", "match_exposure", "edited_photos", "include_rejected"] as const;

const syncScenesArgs = z
  .object({
    scene_id: z.string().min(1).optional().describe("plan: the `scene_id` of lr_segment_scenes. Writes nothing"),
    scenes: z
      .array(
        z.object({
          scene: z.number().int().min(1).describe("the scene's number"),
          source: uuid.optional().describe("the edited photo to copy; omitted, the scene's key photo or its only edited one"),
          ramp_to: uuid.optional().describe("with source: a second edited photo; the photos between go smoothly from one look to the other"),
        }).refine((s) => s.ramp_to === undefined || (s.source !== undefined && s.source !== s.ramp_to), "ramp_to needs another photo as source"),
      )
      .min(1)
      .max(MAX_SCENE_PHOTOS)
      .refine((list) => new Set(list.map((s) => s.scene)).size === list.length, "name each scene once")
      .optional()
      .describe("only these scenes; omitted, every scene with an edited photo"),
    one_scene: z.boolean().optional().describe("treat all photos of the scene_id as one scene, number 1, however they were cut: for photos the user picked together, such as a sunset (default false)"),
    parameter_mask: z.array(z.enum(MASK_GROUPS)).min(1).optional().describe("which groups to copy, as lr_sync_series (default all)"),
    match_exposure: z.boolean().optional().describe(`even out the camera's exposure from shutter, aperture and ISO, up to ${MAX_EV} EV (default true)`),
    edited_photos: z.enum(["skip", "replace"]).optional().describe('photos that already have Develop edits: "skip" leaves them alone (default)'),
    include_rejected: z.boolean().optional().describe("rejected photos too (default false)"),
    plan_id: z.uuid().optional().describe("write: the `plan_id` of an earlier answer, alone. Again with the same one goes on where it stopped"),
    retry_failed: z.boolean().optional().describe("with plan_id: try the photos that failed again (default false)"),
  })
  .refine((a) => (a.scene_id === undefined) !== (a.plan_id === undefined), "give scene_id to plan, or plan_id to write")
  .refine((a) => a.plan_id === undefined || PLANNING.every((k) => a[k] === undefined), "with plan_id the plan is already made: leave out everything but retry_failed")
  .refine((a) => a.retry_failed === undefined || a.plan_id !== undefined, "retry_failed needs plan_id");

export const SYNC_SCENE_DEFS: ToolDef[] = [
  {
    name: "lr_sync_scenes",
    groups: ["culling", "develop"],
    title: "Give each scene the look of its edited photo",
    description:
      "After lr_segment_scenes: once the user or you edited one photo per scene, give the rest of each scene its look. Where the light goes one way through a scene, as at sunset, edit its first and last photo (`drift` names them): the photos " +
      "between get a smooth blend by capture time and light; `one_scene` when the cut went through it. Two calls. With scene_id it only plans: per scene the `source`, `look` (copy or ramp), how many `photos`, `already_edited` and `rejected` ones left alone, `exposure_shift` (EV, " +
      "from the camera's settings; `shift_checked_on_render` photos taken a minute or more from the edited one are rendered when written, and lose as much of it as made them too bright or too dark: `shift_held_back`), `exposure_far_off` (a flash or a bracket: these get no shift, look at them) and `changes_at_once` (a profile, switch or style that differs between the two looks and changes half way); `waiting` lists the scenes without an " +
      "edited photo and which to `edit`. Show the user the plan. On their yes, call with plan_id alone: it writes, with a snapshot on every photo first, about 30 seconds a call; while `complete` is false call again, after a restart too. " +
      "Crop, masks, spots and AI edits are not copied. Photos locked against AI edits come back under `failed` as EDIT_PROTECTED, those the user edited or rejected after the plan as EDITED_SINCE or REJECTED_SINCE. For photos that are not a scene use lr_sync_series, which can also match the brightness by rendering. Not while a session is open.",
    schema: syncScenesArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof syncScenesArgs>) => syncScenes(ctx, a), args as z.infer<typeof syncScenesArgs>),
  },
];
