// The MCP definitions of lr_spots (GitHub issues #309 and #372, tools-spots.ts) and lr_spot_variations (#372,
// tools-spot-variations.ts).

import { z } from "zod";
import { DESTRUCTIVE, PER_PHOTO, uuid } from "./defs-develop.js";
import { STATUS } from "./defs-develop-panels.js";
import { TIMED, type ToolDef } from "./defs-shared.js";
import { spotVariations, type SpotVariationsArgs } from "./tools-spot-variations.js";
import { spots, type SpotsArgs } from "./tools-spots.js";

const share = z.number().min(0).max(1);
const spotsArgs = z.object({
  uuid,
  action: z.enum(["list", "set_opacity", "delete", "move", "set_type", "refresh"]),
  index: z.number().int().min(1).optional().describe('every action but list: the spot, 1 = the first in action "list"'),
  id: z.string().min(1).optional().describe('every action but list: that spot\'s id from action "list"'),
  opacity: share.optional().describe("set_opacity: 0-1"),
  to: z.object({ x: share, y: share }).optional().describe("move: where the spot's middle goes, 0-1 of the preview from its top left"),
  move_source: z.boolean().optional().describe("move: true moves the place it copies from along; left out, that stays"),
  type: z.enum(["remove", "heal", "clone"]).optional().describe("set_type"),
  generative_ai: z.boolean().optional().describe("set_type remove: true has Adobe's servers make new content, only when the user asked for generative AI; left out: Lightroom fills in from the photo itself"),
  confirm: z.literal(true).optional().describe("delete: must be true, the user agreed to remove this spot"),
});
const variationsArgs = z.object({
  uuid,
  index: z.number().int().min(1).describe('the spot, from lr_spots action "list"'),
  id: z.string().min(1).describe("that spot's id from the same list"),
  pick: z.string().min(1).optional().describe("the variation_id the user chose; left out: show them all"),
});

export const SPOT_DEFS: ToolDef[] = [
  {
    name: "lr_spots",
    groups: ["develop"],
    title: "List, move, change or delete Remove spots",
    description:
      'The Remove tool\'s spots on one photo. "list" gives each spot\'s index, id, type (heal_patchmatch is Remove, heal, clone), opacity 0-1 and, where Lightroom stores them, fill ("firefly" is generative AI) and `at` (x, y of its first brush dab, 0-1). ' +
      '"set_opacity" sets one spot\'s opacity, on type heal only. "move" brings a spot to a place on the preview and answers where it and its source are then (it takes a few steps, some 20 s). "set_type" makes it Remove, Heal or Clone. On a spot made with generative AI (fill "firefly"), set_type "clone", "heal" or "remove" without generative_ai throws the generated content away (`content_lost`): ask the user before that. Such a spot stores no source, so move_source is refused, and Lightroom does not always take a move or another type on one: not_taken says so. ' +
      '"refresh" asks for new results of a generative AI spot; lr_spot_variations compares the ones it has. "delete" removes one spot and needs confirm: true: ask the user first. ' +
      "Every action but list needs the spot's index and id as listed; a spot at that index with another id is refused, since deleting a spot renumbers the ones after it. An applied change gives `spots`, the new list; otherwise list again. No spot can be added. " +
      `Every action opens the photo in Develop. ${STATUS} ${PER_PHOTO} Needs Lightroom Classic 14.1 or later. Refresh is [unverified] in Lightroom. Show the user the result. ${TIMED}`,
    schema: spotsArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(spots, args as SpotsArgs),
  },
  {
    name: "lr_spot_variations",
    groups: ["develop"],
    title: "Compare the results of a generative Remove spot",
    description:
      "A spot removed with generative AI has several results, and Lightroom shows one at a time. This renders each and gives one picture with all of them side by side, cut around the spot: A is the one the photo has. The photo is put back afterwards (`put_back`). " +
      "Show the user the picture and let them choose, then call again with pick = that `variation_id`: the photo then keeps it. " +
      '`status`: compared, no_variations (Lightroom has no other; lr_spots action "refresh" asks for new ones), applied (the pick), unchanged, not_taken, skipped or failed, with `reason`. A spot made without generative AI is refused. ' +
      `${PER_PHOTO} Some 5 s for each result. Needs Lightroom Classic 14.1 or later. ${TIMED}`,
    schema: variationsArgs,
    annotations: DESTRUCTIVE,
    run: (tools, args) => tools.call(spotVariations, args as SpotVariationsArgs),
  },
];
