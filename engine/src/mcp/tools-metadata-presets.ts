// Metadata presets (GitHub issue #309 group 1; plugin MetadataPresets.lua): lr_list_presets kind "metadata" and
// lr_apply_metadata_preset. Only an id from the current listing is sent, and the plugin checks it again. The apply
// writes one photo per command between sessions (SessionManager.whenIdle), as lr_set_iptc does.

import { TEXT_KEYS, writeEach } from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError } from "./errors.js";
import { written } from "./tools-catalog.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type ApplyMetadataPresetArgs = { uuids: string[]; preset_id?: string | undefined; preset_name?: string | undefined; confirm: boolean };
type MetadataPreset = { name: string; id: string };

export async function listMetadataPresets(ctx: ToolContext): Promise<MetadataPreset[]> {
  return (await ctx.deps.client.request("list_metadata_presets", {})).presets;
}

/** The preset an id or a name means: the exact name first, else the only one that matches case aside. */
function choose(all: readonly MetadataPreset[], args: ApplyMetadataPresetArgs): MetadataPreset {
  const fold = args.preset_name?.toLowerCase();
  const near = all.filter((p) => (args.preset_id !== undefined ? p.id === args.preset_id : p.name.toLowerCase() === fold));
  const found = near.find((p) => p.name === args.preset_name) ?? (near.length === 1 ? near[0] : undefined);
  if (found) return found;
  if (near.length > 1) throw new ToolError("AMBIGUOUS_PRESET", "Several metadata presets have that name: call again with preset_id.", false, { candidates: near });
  throw new ToolError("PRESET_NOT_FOUND", `No metadata preset fits ${JSON.stringify(args.preset_id ?? args.preset_name)}. lr_list_presets with kind "metadata" lists them.`, false);
}

/** lr_set_iptc's field names by the plugin's SDK metadata keys; any other key stays as it came. */
const TOOL_NAMES = new Map<string, string>(Object.entries(TEXT_KEYS).map(([tool, sdk]) => [sdk, tool]));

export async function applyMetadataPreset(ctx: ToolContext, args: ApplyMetadataPresetArgs): Promise<ToolOutput> {
  return run(ctx, "lr_apply_metadata_preset", args, async () => {
    if (args.confirm !== true) throw new ToolError("CONFIRM_REQUIRED", "A metadata preset can overwrite any metadata field: ask the user, then call again with confirm: true.", false);
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_apply_metadata_preset", async () => {
      const preset = choose(await listMetadataPresets(ctx), args);
      let partial = false;
      const out = await writeEach<Record<string, unknown>>(
        args.uuids,
        async (uuid) => {
          const r = await ctx.deps.client.request("apply_metadata_preset", { photo_uuid: uuid, preset_id: preset.id }, { timeoutMs: WRITE_TIMEOUT_MS });
          partial ||= r.partial === true;
          const side = (k: "before" | "after") => Object.fromEntries(r.changes.map((c) => [TOOL_NAMES.get(c.field) ?? c.field, c[k]]));
          return { uuid: r.uuid, filename: r.filename, write_error: r.write_error, after_error: r.after_error, before: side("before"), after: r.after_error === undefined ? side("after") : undefined };
        },
        (r) => (Object.keys(r.after).length > 0 ? null : "Nothing readable changed: the photo already held the preset's values, or Lightroom ignored the preset."),
        "metadata",
        "NOTHING_CHANGED",
      );
      return written(out, {
        preset,
        ...(partial ? { partial: "Lightroom did not give all metadata fields: only lr_set_iptc's fields and keywords were compared." } : {}),
        undo:
          "`before` and `after` list only what changed. Put back with lr_set_iptc (its fields), lr_set_keywords, lr_set_rating, lr_set_color_label " +
          "or lr_set_gps; anything else with Edit > Undo in Lightroom.",
      });
    });
  });
}
