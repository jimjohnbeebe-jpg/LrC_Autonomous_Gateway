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
  action: z.enum(["find", "remove"]),
  confirm: z.literal(true).optional().describe("remove: must be true, the user saw who is marked in Lightroom and agreed"),
  protect: z.array(z.object({ label: z.string().min(1).max(60), box })).max(10).optional().describe("remove: the people and things that must stay as they are, each boxed in 0-1 of the preview from its top left; [] when there are none"),
});

export const PEOPLE_DEFS: ToolDef[] = [
  {
    name: "lr_remove_people",
    groups: ["develop"],
    title: "Remove distracting people",
    description:
      "Lightroom's Distracting People: strangers in the background found and removed with generative AI. Two steps. " +
      '"find" has Lightroom mark them and leaves the photo open in Develop, in the Remove tool, for the user to look at; Lightroom does not tell whom it found or how many, so ask the user. Nothing is removed. ' +
      '"remove" needs confirm: true. Look at lr_get_preview first and box the subjects that must stay in `protect`. It takes a snapshot, removes everybody Lightroom marked (single ones cannot be chosen) and returns a picture: in red exactly what was altered, beside the photo now. ' +
      "`protected.touched` and `warning` say when that reaches a protected box: show the user and ask whether to keep it. " +
      "`status`: applied, nothing_removed (nobody was found, or generative AI is off in Lightroom's Preferences, or there is no internet), skipped or failed, with `reason`. " +
      `It can take two minutes. Runs between sessions only. Needs Lightroom Classic 14.5 or later and generative AI allowed in its Preferences. [unverified] in Lightroom on a photo with people. ${TIMED}`,
    schema: peopleArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(removePeople, args as RemovePeopleArgs),
  },
];
