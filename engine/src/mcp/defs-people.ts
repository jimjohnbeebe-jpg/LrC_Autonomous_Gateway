// The MCP definition of lr_remove_people (GitHub issue #373, tools-people.ts).

import { z } from "zod";
import { boxProblem } from "../metrics/index.js";
import { DESTRUCTIVE, uuid } from "./defs-develop.js";
import { TIMED, type ToolDef } from "./defs-shared.js";
import { removePeople, type RemovePeopleArgs } from "./tools-people.js";

const share = z.number().min(0).max(1);
const box = z.object({ x: share, y: share, w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) }).refine((b) => boxProblem(b) === null, "the box must lie within the picture");
const peopleArgs = z.object({
  uuid,
  confirm: z.literal(true).optional().describe("must be true: the user was told that Lightroom does not say whom it will remove, and agreed"),
  protect: z.array(z.object({ label: z.string().min(1).max(60), box })).max(10).optional().describe("The people and things that must stay as they are, each boxed in 0-1 of the preview from its top left; [] when there are none"),
});

export const PEOPLE_DEFS: ToolDef[] = [
  {
    name: "lr_remove_people",
    groups: ["develop"],
    title: "Remove distracting people",
    description:
      "Lightroom's Distracting People: strangers in the background found and removed with generative AI, in one go. " +
      "Lightroom does not tell a plug-in whom it found or how many, so they cannot be shown before: tell the user that and ask; confirm: true is their yes. Look at lr_get_preview first and box the subjects that must stay in `protect`. " +
      "It takes a snapshot, removes everybody Lightroom takes for distracting (single ones cannot be chosen) and returns a picture: in red exactly what was altered, beside the photo now; tiny faint specks, which come from Lightroom's own rendering, are left out and counted (`specks_left_out`). " +
      "`protected.touched` and `warning` say when that reaches a protected box: show the user and ask whether to keep it. " +
      "`status`: applied, nothing_removed (nobody was found, or generative AI is off in Lightroom's Preferences, or there is no internet), skipped or failed, with `reason`. `restart_lightroom`: Lightroom did not recover; stop and ask the user to restart it. " +
      `It takes about 40 s, at most two minutes. Runs between sessions only. Needs Lightroom Classic 14.5 or later and generative AI allowed in its Preferences. That protect warns on real people is [unverified]. ${TIMED}`,
    schema: peopleArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(removePeople, args as RemovePeopleArgs),
  },
];
