// protection_mode of lr_set_rating, lr_set_flag and lr_set_color_label (GitHub issue #404, first slice): with
// fill_empty_fields a photo that already has a mark of that kind keeps it. The plugin decides, inside its write gate
// (plugin\LrC-AVG.lrplugin\Marks.lua fill_mark); a plugin without that command refuses each photo (unknown_command, which
// reaches the client as FEATURE_UNAVAILABLE, errors.ts) and writes nothing. Without the mode the tools overwrite, as before.

import { z } from "zod";
import type { PhotoWrite } from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import type { ToolContext } from "./tools-shared.js";

export const protectionMode = z
  .enum(["overwrite", "fill_empty_fields"])
  .optional()
  .describe(
    "overwrite (default) replaces what the photo has. fill_empty_fields writes only on photos that have no mark of this kind, also when the user sets one while the call runs; " +
      "the photos that keep another one are in `passed_over` with their `current` value (a label \"white\" is a custom one). Use it when the user has marked some photos already. To put values back, call without it.",
  );
export type ProtectionMode = z.infer<typeof protectionMode>;

/** What the tool's answer says of the mode; nothing for the default. */
export const modeOf = (mode: ProtectionMode): Record<string, unknown> => (mode === "fill_empty_fields" ? { protection_mode: mode } : {});

/** `T` is what the field's own command answers: a number for rating and flag, a name for label. */
export async function fillMark<T extends number | string>(ctx: ToolContext, uuid: string, field: "rating" | "flag" | "label", value: T): Promise<PhotoWrite<T>> {
  const r = await ctx.deps.client.request("fill_mark", { photo_uuid: uuid, field, value }, { timeoutMs: WRITE_TIMEOUT_MS });
  return r as PhotoWrite<T>;
}
