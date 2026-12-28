// The MCP definitions of GitHub issue #422 (tools-enhance.ts): lr_set_enhance and lr_check_print_size.

import { z } from "zod";
import { PER_PHOTO, WRITE, uuid, uuids } from "./defs-develop.js";
import { TIMED, type ToolDef } from "./defs-shared.js";
import { checkPrintSize, setEnhance, type CheckPrintSizeArgs, type SetEnhanceArgs } from "./tools-enhance.js";

const enhanceArgs = z.object({
  uuids: uuids(25),
  option: z.enum(["raw_details", "super_resolution"]).describe("raw_details: finer detail and fewer artifacts from a raw file, same size; super_resolution: twice the width and height"),
  active: z.boolean().describe("on or off"),
});
const length = (what: string) => z.number().positive().max(2000).describe(what);
const printArgs = z.object({
  uuid,
  width: length("the paper's width; the paper is turned to the photo's orientation"),
  height: length("the paper's height"),
  unit: z.enum(["in", "cm"]).optional().describe("of all lengths; default in"),
  viewing_distance: length("how far away people look at it; left out: the print's diagonal").optional(),
});

export const ENHANCE_DEFS: ToolDef[] = [
  // Times: Super Resolution on 14.9 s, Raw Details on 3.7 s [handle: docs\reports\phase11\AI-PANELS-356.md run 1].
  {
    name: "lr_set_enhance",
    groups: ["develop"],
    title: "Raw Details and Super Resolution",
    description:
      "Turn Lightroom's Raw Details or Super Resolution (Detail panel) on or off on photos named by uuid. AI Denoise is lr_apply_denoise. " +
      "Super Resolution and Denoise exclude each other: a photo with Denoise is skipped with `conflict` \"denoise\" and not changed. Then ask the user which one they want; never turn Denoise off unasked. Denoise also takes the place of Raw Details. " +
      "A photo Lightroom does not offer the option for (Raw Details on a JPEG) is skipped or fails with `reason`, and nothing is changed. " +
      "Super Resolution takes about 15 s a photo and doubles the exported width and height (`pixels` before and after); crop, masks and previews stay as they are, and the catalog's own width and height do not change. " +
      "For a print, ask lr_check_print_size first whether it is needed. " +
      "`status`: applied, unchanged (it was so already), not_taken (put back from its snapshot; `put_back` says whether that worked), skipped or failed. Each photo gives `enhance` before and after: which of the three are on. " +
      `${PER_PHOTO} Needs Lightroom Classic 15.3 or later. ${TIMED}`,
    schema: enhanceArgs,
    annotations: WRITE,
    run: (tools, args) => tools.call(setEnhance, args as SetEnhanceArgs),
  },
  {
    name: "lr_check_print_size",
    groups: ["develop", "files"],
    title: "Is this photo big enough for a print?",
    description:
      "Say whether one photo, as cropped now, has enough pixels for a print of a given size (\"I want a 24 x 36 print\"), whether Super Resolution is needed for it, and the largest print it is good for. It reads only and changes nothing. " +
      "`verdict`: enough, super_resolution (enough once that is on) or too_few; `advice` says it in words: tell the user that. `needed_ppi` is what an eye can tell apart at the viewing distance, kept between 150 and 300 (down to 72 for a stated distance). " +
      "`cut_pct`: how much of the photo is cut off to fill the paper; lr_crop with that aspect lets the user choose what. It judges pixels only: look at sharpness and noise at 100 % (lr_get_preview) before advising a large print.",
    schema: printArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(checkPrintSize, args as CheckPrintSizeArgs),
  },
];
