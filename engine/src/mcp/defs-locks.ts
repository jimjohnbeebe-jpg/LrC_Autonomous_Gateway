// The MCP definition of lr_lock_photos (GitHub issue #403, tools-locks.ts).

import { z } from "zod";
import { uuids } from "./defs-catalog.js";
import type { ToolDef } from "./defs-shared.js";
import { lockPhotos } from "./tools-locks.js";

const lockArgs = z.object({ uuids });

export const LOCK_DEFS: ToolDef[] = [
  {
    name: "lr_lock_photos",
    groups: ["library", "culling", "develop"],
    title: "Lock finished photos against AI edits",
    description:
      "Lock photos or virtual copies named by uuid, so that no LrC-AVG tool edits, resets, syncs to, rotates or removes them (EDIT_PROTECTED). Only when the user asks " +
      "for it, or agrees. This tool only locks, and no tool unlocks: never offer to unlock. The user does it in Lightroom's Metadata panel; `note` has the steps to " +
      "give them. Ratings, keywords, other metadata, exports and the user's own edits still work on a locked photo, and a new virtual copy of it (lr_create_virtual_copies) is " +
      "not locked. The lock is kept in the catalog, not in the file. Not while a session is open.",
    schema: lockArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(lockPhotos, args as z.infer<typeof lockArgs>),
  },
];
