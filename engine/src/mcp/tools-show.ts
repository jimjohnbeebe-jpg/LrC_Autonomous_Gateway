// lr_show_photos (GitHub issue #358; plugin ShowPhotos.lua): puts what the user asked to see on their screen. The only tool
// that moves Lightroom and leaves it there [stated: Jim, 2026-12-25, issue #358 "Design rule": the user changes collections
// and photos at any time], so it runs between sessions and says what was open before.

import type { CommandPayloads, CommandResult } from "../bridge/index.js";
import { pipelineOf, rangeParams } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { findCollection } from "./collection-find.js";
import { ToolError } from "./errors.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";
import { filterFields, filterWords } from "./view-filter.js";

export const SHOW_SOURCES = ["all_photographs", "quick_collection", "previous_import"] as const;
export const SHOW_VIEWS = ["grid", "loupe", "compare", "survey", "develop", "before_after"] as const;
export const SHOW_ZOOMS = ["fit", "fill", "100"] as const;

export type ShowPhotosArgs = {
  uuids?: string[] | undefined;
  select_none?: boolean | undefined;
  collection_id?: number | undefined;
  collection?: string | undefined;
  folder?: string | undefined;
  source?: (typeof SHOW_SOURCES)[number] | undefined;
  view?: (typeof SHOW_VIEWS)[number] | undefined;
  zoom?: (typeof SHOW_ZOOMS)[number] | undefined;
  panel?: string | undefined;
};
type Payload = CommandPayloads["show_photos"];
type Shown = CommandResult<"show_photos">;
type Open = Shown["before"];

async function sourceOf(ctx: ToolContext, args: ShowPhotosArgs): Promise<Payload["source"]> {
  if (args.source !== undefined) return { kind: args.source };
  if (args.folder !== undefined) return { kind: "folder", path: args.folder };
  const id = args.collection !== undefined ? (await findCollection(ctx.deps.client, args.collection)).local_id : args.collection_id;
  return id === undefined ? undefined : { kind: "collection", id };
}

/** The names Lightroom may know the slider by, in the photo's own pipeline. */
async function panelNames(ctx: ToolContext, slider: string, uuid: string | undefined): Promise<string[]> {
  const { client, map } = ctx.deps;
  const { settings } = await client.request("get_settings", uuid === undefined ? {} : { photo_uuid: uuid });
  const { pipeline } = pipelineOf(settings);
  if (pipeline === "unknown") throw new ToolError("PIPELINE_UNKNOWN", "This photo is neither a raw nor a rendered photo as this engine knows them, so its panels cannot be named.", false);
  return rangeParams(map, pipeline, [slider]).flatMap((p) => p.candidates);
}

/** The arguments that open `sources` again, or null when no one call can. */
function reopen(sources: Open["sources"]): Record<string, unknown> | null {
  const [one, ...others] = sources;
  if (one === undefined || others.length > 0) return null;
  if (one.kind === "folder" && one.path !== undefined) return { folder: one.path };
  if (one.kind.includes("collection") && one.id !== undefined) return { collection_id: one.id };
  return SHOW_SOURCES.some((s) => s === one.kind) ? { source: one.kind } : null;
}

/** Whether what the call left on show no longer has the filter the user had on: Lightroom keeps one for each source. */
function filterLost(before: Open, after: Open): boolean {
  const had = filterWords(before.filter ?? {});
  return had.length > 0 && (JSON.stringify(before.sources) !== JSON.stringify(after.sources) || JSON.stringify(filterWords(after.filter ?? {})) !== JSON.stringify(had));
}
const restoreFilter = (before: Open): string => `lr_set_library_filter with ${JSON.stringify({ restore: before.filter })}`;

function undoOf(before: Open, after: Open): string {
  const source = reopen(before.sources);
  const back = {
    ...source,
    ...(before.uuids.length > 0 ? { uuids: [before.active, ...before.uuids.filter((u) => u !== before.active)].filter((u) => u !== undefined) } : before.selected_count === 0 ? { select_none: true } : {}),
    view: before.module === "develop" ? "develop" : "grid",
  };
  const some = before.selected_count > before.uuids.length ? ` Only the first ${before.uuids.length} of ${before.selected_count} selected photos are named.` : "";
  const names = before.sources.map((s) => s.name ?? s.kind).join(", ") || "something Lightroom does not name";
  return `To go back, call lr_show_photos with ${JSON.stringify(back)}.${source === null ? ` What was open (${names}) can only be opened by the user.` : ""}${some}${filterLost(before, after) ? ` Then call ${restoreFilter(before)}, which turns the Library filter they had on again.` : ""}`;
}

const opened = (o: Open) => ({ module: o.module ?? null, sources: o.sources.map(({ set_path, ...s }) => ({ ...s, ...(set_path !== undefined ? { set: set_path } : {}) })), active: o.active ?? null, selected_count: o.selected_count, ...(o.filter !== undefined ? { filter_shows_only: filterWords(o.filter) } : {}) });

/** Said when the user's filter could not be turned on again after their source was opened again. */
const notBack = (r: Shown): string | undefined =>
  r.filter_back === false ? `The Library filter they had on (${filterWords(r.before.filter ?? {}).join("; ")}) went off and could not be turned on again${r.filter_back_error !== undefined ? ` (${r.filter_back_error})` : ""}: call ${restoreFilter(r.before)}.` : undefined;

/** What did not go as asked, for the user. */
function problems(r: Shown): string[] {
  const filter = notBack(r);
  return [
    ...(filter !== undefined ? [filter] : filterLost(r.before, r.after) ? [`The Library filter they had on (${filterWords(r.before.filter ?? {}).join("; ")}) is not on what is open now: Lightroom keeps one for each source. Tell the user; \`undo\` turns it on again.`] : []),
    ...(r.selected === false ? ["Lightroom did not hold the selection: look at `after`."] : []),
    ...(r.view_error !== undefined ? [`The view was not changed: ${r.view_error}.`] : []),
    ...(r.zoom_error !== undefined ? [`The zoom was not changed: ${r.zoom_error}.`] : []),
    ...(r.reveal_error !== undefined ? [`The panel was not opened: ${r.reveal_error}.`] : []),
  ];
}

/** Why a photo that is not under a closed stack is not on show, as far as the plugin could tell. Every photo is in All Photographs, so there only a filter is left [inference]. */
function notShowing(r: Shown): string {
  const all = r.searched_all === true;
  if (r.filter === undefined) return "a Library filter hides it, or it is not in what is open";
  const words = filterWords(r.filter);
  if (words.length > 0) return `the Library filter hides it${all ? "" : ", or it is not in what is open"}. The filter lets through only: ${words.join("; ")}. When the user wants to see the photo, lr_set_library_filter with clear turns the filter off`;
  return all ? "Lightroom did not list it, though no Library filter is on" : "it is not in what is open; no Library filter is on";
}

/** The reasons in `hidden`, in words, and the filter when it may be one of them. */
function whyHidden(r: Shown): { note: string; filter: Record<string, unknown> } {
  const has = (why: string): boolean => (r.hidden ?? []).some((h) => h.why === why);
  const note = [...(has("collapsed_stack") ? ["collapsed_stack: under the top photo of a closed stack"] : []), ...(has("not_showing") ? [`not_showing: ${notShowing(r)}`] : [])].join("; ");
  const { library_filter } = has("not_showing") ? filterFields(r) : {};
  return { note: `${note}.`, filter: library_filter === undefined ? {} : { library_filter } };
}

export async function showPhotos(ctx: ToolContext, args: ShowPhotosArgs): Promise<ToolOutput> {
  return run(ctx, "lr_show_photos", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_show_photos", async () => {
      const source = await sourceOf(ctx, args);
      const reveal = args.panel === undefined ? undefined : await panelNames(ctx, args.panel, args.uuids?.[0]);
      const payload: Payload = {
        ...(args.uuids !== undefined ? { uuids: args.uuids } : {}),
        ...(args.select_none === true ? { select_none: true } : {}),
        ...(source !== undefined ? { source } : {}),
        ...(args.view !== undefined ? { view: args.view } : {}),
        ...(args.zoom !== undefined ? { zoom: args.zoom } : {}),
        ...(reveal !== undefined ? { reveal } : {}),
      };
      const r = await ctx.deps.client.request("show_photos", payload, { timeoutMs: WRITE_TIMEOUT_MS });
      const hidden = r.hidden ?? [];
      const why = whyHidden(r);
      const detail = { hidden, ...why.filter, before: opened(r.before), after: opened(r.after) };
      if (args.uuids !== undefined && (r.shown ?? []).length === 0) {
        const back = r.put_back === true ? "What they had open and selected was put back." : "What they had open could not be put back.";
        const lost = notBack(r);
        const grid = r.to_grid === true ? " The Library now shows the grid." : "";
        throw new ToolError("NOT_SHOWING", `None of these photos can be shown there. ${why.note} ${back}${grid}${lost === undefined ? "" : ` ${lost}`} Tell the user${r.searched_all === true ? "." : "; without collection, folder or source the photos are looked for in All Photographs too."}`, false, detail);
      }
      const warnings = problems(r);
      const json = {
        ...(r.shown !== undefined ? { shown: r.shown.length, hidden } : {}),
        ...(hidden.length > 0 ? { hidden_note: why.note, ...why.filter } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        before: detail.before,
        after: detail.after,
        undo: undoOf(r.before, r.after),
      };
      return { json, log: { shown: r.shown?.length, hidden: hidden.length, switched: r.switched, revealed: r.revealed, warnings } };
    });
  });
}
