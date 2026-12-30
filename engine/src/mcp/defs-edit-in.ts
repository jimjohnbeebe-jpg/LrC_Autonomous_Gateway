// The MCP definition of lr_edit_in (GitHub issue #398, tools-edit-in.ts).

import { z } from "zod";
import { COLOR_SPACES } from "../library/index.js";
import { META_WRITE } from "./defs-files.js";
import type { ToolDef } from "./defs-shared.js";
import { editIn, type EditInArgs } from "./tools-edit-in.js";

const editInArgs = z.object({
  uuid: z.string().min(1).describe("the photo's uuid (from lr_search_photos or lr_get_selected_photos); a virtual copy goes with its own edits"),
  editor: z.string().trim().min(1).max(100).optional().describe('the editor\'s name: "Photoshop", or one the user approved. Omit it to get the list; a path is refused'),
  color_space: z.enum(COLOR_SPACES).optional().describe("the TIFF's color space for an approved program (default ProPhotoRGB, which keeps every color; DisplayP3 or sRGB for a program that ignores profiles)"),
  bit_depth: z.union([z.literal(8), z.literal(16)]).optional().describe("the TIFF's bits per channel (default 16)"),
});

export const EDIT_IN_DEFS: ToolDef[] = [
  {
    name: "lr_edit_in",
    groups: ["files"],
    title: "Edit in Photoshop or another editor",
    description:
      "Open one photo in Photoshop or another photo editor on the user's PC, for what Lightroom cannot do (layers, compositing, retouching). Only when the user asked to open it there: a program opens on their screen. " +
      "Without editor nothing opens and it lists `editors`. \"Photoshop\" sends a raw through Lightroom's own Edit in Photoshop: the photo opens in Develop, then in Photoshop, and what the user saves becomes a photo of its own. " +
      "The other editors are programs the user put on a list on the Plug-in Manager page, which no tool can change; EDITOR_NOT_APPROVED: tell them where. These get a new TIFF of the photo as edited, " +
      "full size, 16 bit, ProPhoto RGB unless said otherwise, with its GPS position: `file`, beside the photo as \"<name>-Edit.tif\" (never over an older one), in the catalog as `uuid`, above the photo in its stack. Tell the user the program, " +
      "the file and its color profile. The user does the editing and saves; this cannot see or press anything in that program. A call for a photo that was sent before makes another TIFF, without the user's work in the first: to go on with that one, they open it themselves. " +
      `Runs between sessions only. Not yet tried in Lightroom, except that its Edit in Photoshop opened a raw and brought the copy back. ${META_WRITE}`,
    schema: editInArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call(editIn, args as EditInArgs),
  },
];
