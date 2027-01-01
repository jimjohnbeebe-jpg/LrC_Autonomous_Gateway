// What the user has open in Lightroom, and whether the active photo is the one the last call was about (GitHub issues
// #326, #324) and the Library filter over it (#375), for the tools that describe the photo, the selection and the catalog. Both are read anew on each call:
// the user may change collections at any time.

import { BridgeError } from "../bridge/index.js";
import type { ToolContext } from "./tools-shared.js";
import { filterFields } from "./view-filter.js";

export const SOURCE_PLUGIN_NOTICE =
  "This LrC-AVG plugin is older than the engine and does not say which collection or folder is open: update the plugin and restart Lightroom. Until then ask the user for the collection's name.";
const NOT_ONE_COLLECTION = "What is open in Lightroom is not one collection: when the user means \"the current collection\", tell them what is open and ask.";
/** Lightroom names no source while a saved web, slideshow, print or book collection is open [handle: docs\reports\phase11\SOURCE-326.md, "Collections made by hand"]. */
const UNSUPPORTED =
  "Something is open that Lightroom does not name to plugins, most likely a saved web, slideshow, print or book collection. Do not take another collection for it: tell the user, ask its name, and " +
  "for its photos ask them to select them all in Lightroom (Ctrl+A), then call lr_get_selected_photos.";
const COLLECTIONS: ReadonlySet<string> = new Set(["collection", "smart_collection", "published_collection"]);

/** `active_sources`, `selected_count`, `library_filter`, and `active_sources_note` when what is open is not one collection or is not known. Never throws. */
export async function sourceFields(ctx: ToolContext): Promise<Record<string, unknown>> {
  try {
    const { selected_count, sources, ...read } = await ctx.deps.client.request("get_active_sources", {});
    const filter = filterFields(read);
    if (sources.length === 0) return { active_sources: [{ kind: "unsupported" }], selected_count, active_sources_note: UNSUPPORTED, ...filter };
    // `set`, as lr_list_collections names it.
    const active_sources = sources.map(({ set_path, ...s }) => ({ ...s, ...(s.kind.includes("collection") && s.id !== undefined ? { set: set_path ?? null } : {}) }));
    const one = sources.length === 1 && COLLECTIONS.has(sources[0]?.kind ?? "");
    return { active_sources, selected_count, ...(one ? {} : { active_sources_note: NOT_ONE_COLLECTION }), ...filter };
  } catch (err) {
    const old = err instanceof BridgeError && err.code === "unknown_command";
    const why = err instanceof Error ? err.message : String(err);
    return { active_sources: null, selected_count: null, active_sources_note: old ? SOURCE_PLUGIN_NOTICE : `Lightroom did not say what is open (${why}): read it again, or ask the user.` };
  }
}

/**
 * `active_photo_note` when the active photo is none of those the last call that named a photo was about. Not when it is still
 * the active one of the selection last read and the last call was about photos of that selection: rating part of a
 * selection moved nothing. An edit session forgets the read, as it opens its photo itself (tools-shared.ts run) (docs\reports\phase11\QA-1.11.0.md, Gemini's run "Classify").
 */
export function movedPhoto(ctx: ToolContext, uuid: string | undefined, filename: unknown): Record<string, unknown> {
  const last = ctx.lastPhotos;
  if (uuid === undefined || last.length === 0 || last.includes(uuid)) return {};
  const read = ctx.lastSelection;
  if (read?.active === uuid && last.every((u) => read.photos.has(u))) return {};
  const name = typeof filename === "string" ? filename : uuid;
  return {
    active_photo_note:
      `The active photo is now ${name}, not one the last calls were about (${last.slice(0, 3).join(", ")}${last.length > 3 ? ", …" : ""}). ` +
      "The user may have selected it, or Lightroom may have moved: say the file name and ask the user before you change anything on it.",
  };
}
