// protection_mode of lr_set_rating, lr_set_flag and lr_set_color_label. fill_empty_fields (GitHub issue #404, first slice):
// a photo that already has a mark of that kind keeps it. skip_marked_photos (issue #419): a photo that has any rating, flag
// or label is left alone, except for the marks LrC-AVG made in the same cull (own-marks.ts), since the three marks are three
// tools. The plugin decides, inside its write gate (plugin\LrC-AVG.lrplugin\Marks.lua fill_mark, mark_unmarked); a plugin
// without the command refuses each photo (unknown_command, which reaches the client as FEATURE_UNAVAILABLE, errors.ts) and
// writes nothing. Without a mode the tools overwrite, as before.

import { z } from "zod";
import { flagName, type PhotoWrite } from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ownMarks } from "./own-marks.js";
import type { ToolContext } from "./tools-shared.js";

export const protectionMode = z
  .enum(["overwrite", "fill_empty_fields", "skip_marked_photos"])
  .optional()
  .describe(
    "overwrite (default) replaces what the photo has. fill_empty_fields writes only on photos that have no mark of this kind, also when the user sets one while the call runs; " +
      "the photos that keep another one are in `passed_over` with their `current` value (a label \"white\" is a custom one). skip_marked_photos leaves a photo alone when the user gave it any rating, flag or label " +
      "(`marks` in `passed_over`); what LrC-AVG set with this mode in the last 12 hours does not count, so use it for every mark of a cull. Use one of them when the user has marked some photos already. To put values back, call lr_undo_marks.",
  );
export type ProtectionMode = z.infer<typeof protectionMode>;

/** What the tool's answer says of the mode; nothing for the default. */
export const modeOf = (mode: ProtectionMode): Record<string, unknown> => (mode === undefined || mode === "overwrite" ? {} : { protection_mode: mode });

/** How a call's marks are taken back (issue #418). */
export const UNDO_MARKS = "lr_undo_marks with this operation_id puts back every photo it changed, and keeps what the user changed since. One photo: call this tool on it with its `before` value.";

type Field = "rating" | "flag" | "label";

/**
 * How a call writes its mark on one photo: with `plain`, the field's own command, or by the mode. `T` is what the field's
 * own command answers: a number for rating and flag, a name for label.
 */
export function markWriter<T extends number | string>(ctx: ToolContext, mode: ProtectionMode, field: Field, value: T, plain: (uuid: string) => Promise<PhotoWrite<T>>): (uuid: string) => Promise<PhotoWrite<T>> {
  const timeout = { timeoutMs: WRITE_TIMEOUT_MS };
  if (mode === "fill_empty_fields") return async (uuid) => (await ctx.deps.client.request("fill_mark", { photo_uuid: uuid, field, value }, timeout)) as PhotoWrite<T>;
  if (mode !== "skip_marked_photos") return plain;
  const own = ownMarks(ctx.deps.journal?.read() ?? [], ctx.deps.client.hello()?.catalog_path, ctx.now());
  return async (uuid) => {
    const mine = own.get(uuid);
    const r = await ctx.deps.client.request("mark_unmarked", { photo_uuid: uuid, field, value, ...(mine ? { own: mine } : {}) }, timeout);
    return { ...r, marks: r.marks ? { ...r.marks, flag: flagName(r.marks.flag) } : undefined } as PhotoWrite<T>;
  };
}
