// GitHub issue #309 group 3: lr_list_export_presets (library\export-presets.ts: files on this PC, no plugin command) and
// lr_get_publish_status (the plugin's Publish.lua). Both only read, so they run at any time, a session open or not.

import type { CommandPayloads } from "../bridge/index.js";
import { CATALOG_READ_TIMEOUT_MS, DEFAULT_PAGE, exportPresetRoots, listExportPresets } from "../library/index.js";
import { toToolError } from "./errors.js";
import { PAGE_WAIT_MS, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

const USER_ONLY = "Presets stored with the catalog were not looked for";

/** The open catalog's path, or why it is not known: Lightroom's own presets are listed without it. */
async function openCatalog(ctx: ToolContext): Promise<{ path?: string; note?: string }> {
  try {
    await ctx.deps.ensureBridge(PAGE_WAIT_MS);
  } catch (err) {
    return { note: `${USER_ONLY}: Lightroom is not connected (${toToolError(err).code}).` };
  }
  const path = ctx.deps.client.hello()?.catalog_path;
  return path ? { path } : { note: `${USER_ONLY}: the plugin did not say which catalog is open.` };
}

export function listPresetFiles(ctx: ToolContext, args: { folder?: string | undefined }, env: NodeJS.ProcessEnv = process.env): Promise<ToolOutput> {
  return run(ctx, "lr_list_export_presets", args, async () => {
    const catalog = await openCatalog(ctx);
    const r = await listExportPresets(exportPresetRoots(catalog.path, env), args.folder);
    const usable = r.presets.filter((p) => p.usable).length;
    const notes = [
      ...(catalog.note !== undefined ? [catalog.note] : []),
      ...(env["APPDATA"] ? [] : ["APPDATA is not set, so Lightroom's own preset folder is not known."]),
      ...r.notes,
      ...(args.folder !== undefined && r.presets.length === 0 ? [`No preset folder is called "${args.folder}": see folders.`] : []),
    ];
    return { json: { count: r.presets.length, usable, folders: r.folders, presets: r.presets, ...(notes.length > 0 ? { notes } : {}) }, log: { count: r.presets.length, usable } };
  });
}

export type PublishStatusArgs = { service_id?: number | undefined; collection_id?: number | undefined; limit?: number | undefined; offset?: number | undefined };

export function getPublishStatus(ctx: ToolContext, args: PublishStatusArgs): Promise<ToolOutput> {
  return run(ctx, "lr_get_publish_status", args, async () => {
    await ctx.deps.ensureBridge();
    const offset = args.offset ?? 0;
    const payload: CommandPayloads["get_publish_status"] = {
      ...(args.service_id !== undefined ? { service_id: args.service_id } : {}),
      ...(args.collection_id !== undefined ? { collection_id: args.collection_id } : {}),
      offset,
      limit: args.limit ?? DEFAULT_PAGE,
    };
    const { count, ...lists } = await ctx.deps.client.request("get_publish_status", payload, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    const returned = (lists.photos ?? lists.collections ?? lists.services ?? []).length;
    return { json: { count, offset, returned, has_more: offset + returned < count, ...lists }, log: { count, returned } };
  });
}
