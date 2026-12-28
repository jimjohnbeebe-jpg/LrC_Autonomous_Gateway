// lr_import_photos' metadata_preset and develop_preset (GitHub issue #353): the presets an import's arguments mean, chosen
// before any file is copied or imported, and what is sent with each photo (plugin Import.lua, catalog:addPhoto).

import type { BridgeClient } from "../bridge/index.js";
import { brief, listPresets } from "../presets/index.js";
import { ToolError, toToolError } from "./errors.js";
import { TRANSFER_PLUGIN } from "./tools-collections.js";
import { listMetadataPresets } from "./tools-metadata-presets.js";
import { needPlugin, type ToolContext } from "./tools-shared.js";

export type ImportPresetArgs = { metadata_preset?: string | undefined; develop_preset?: string | undefined };
/** `named` goes into the answer, `payload` into every import_photo. */
export type ImportPresets = { named: Record<string, unknown>; payload: { metadata_preset?: string; develop_preset?: string } };

const NOTHING = "Nothing was copied or imported.";

/** The one preset with this id, else of this name: exactly, or the only one that matches case aside. */
function pick<T extends { name: string }>(kind: "metadata" | "Develop", all: readonly T[], idOf: (p: T) => string, wanted: string): T {
  const same = (a: string) => a.toLowerCase() === wanted.toLowerCase();
  const byId = all.find((p) => same(idOf(p)));
  if (byId) return byId;
  const near = all.filter((p) => same(p.name));
  const exact = near.filter((p) => p.name === wanted);
  const fits = exact.length > 0 ? exact : near;
  if (fits.length === 1) return fits[0] as T;
  const id = kind === "metadata" ? "id" : "uuid";
  if (fits.length > 1) throw new ToolError("PRESET_AMBIGUOUS", `${fits.length} ${kind} presets are called "${wanted}": give the ${id} instead. ${NOTHING}`, false, { candidates: fits });
  throw new ToolError("PRESET_NOT_FOUND", `No ${kind} preset of Lightroom's has the ${id} or name "${wanted}". lr_list_presets${kind === "metadata" ? ' with kind "metadata"' : ""} lists them. ${NOTHING}`, false);
}

/** Refuses a plugin that would drop the presets and import without them. It asks with empty ones, so nothing is imported. */
export async function requireImportPresets(client: BridgeClient): Promise<void> {
  try {
    await client.request("import_photo", { path: "", metadata_preset: "", develop_preset: "" });
  } catch (err) {
    const error = toToolError(err);
    if (error.message.includes("metadata_preset must be")) return;
    if (error.code !== "BAD_REQUEST") throw error;
  }
  throw new ToolError("PLUGIN_TOO_OLD", `Presets at import need a newer LrC-AVG plugin than the one Lightroom runs. Restart Lightroom so it loads the current plugin, or import without them. ${NOTHING}`, false);
}

export async function importPresets(ctx: ToolContext, args: ImportPresetArgs): Promise<ImportPresets> {
  const { metadata_preset: metadata, develop_preset: develop } = args;
  const out: ImportPresets = { named: {}, payload: {} };
  if (metadata === undefined && develop === undefined) return out;
  await ctx.deps.ensureBridge();
  needPlugin(ctx, "lr_import_photos", TRANSFER_PLUGIN, "it imports photos");
  await requireImportPresets(ctx.deps.client);
  if (metadata !== undefined) {
    const p = pick("metadata", await listMetadataPresets(ctx), (x) => x.id, metadata);
    // An id can be a file's path, and addPhoto takes a UUID [handle: API Reference 15.2, LrApplication.html metadataPresets; 16.1, LrCatalog.html:547].
    if (/[\\/]/.test(p.id)) throw new ToolError("PRESET_NOT_USABLE", `Lightroom lists the metadata preset "${p.name}" by its file, not by an id an import takes. Import without it, then use lr_apply_metadata_preset. ${NOTHING}`, false);
    out.named["metadata_preset"] = p;
    out.payload.metadata_preset = p.id;
  }
  if (develop !== undefined) {
    // Lightroom can list one preset twice, as a favourite and in its own group (presets\lightroom.ts choosePreset).
    const all = new Map((await listPresets(ctx.deps.client)).filter((p) => p.scope === "lightroom").map((p) => [p.uuid, brief(p)]));
    const p = pick("Develop", [...all.values()], (x) => x.uuid, develop);
    out.named["develop_preset"] = p;
    out.payload.develop_preset = p.uuid;
  }
  return out;
}
