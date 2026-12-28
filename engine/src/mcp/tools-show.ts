// lr_show_photos (GitHub issue #358; plugin ShowPhotos.lua): puts what the user asked to see on their screen. The only tool
// that moves Lightroom and leaves it there [stated: Jim, 2026-12-25, issue #358 "Design rule": the user changes collections
// and photos at any time], so it runs between sessions and says what was open before.

import type { CommandPayloads, CommandResult } from "../bridge/index.js";
import { pipelineOf, rangeParams } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { findCollection } from "./collection-find.js";
import { ToolError } from "./errors.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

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

function undoOf(before: Open): string {
  const source = reopen(before.sources);
  const back = {
    ...source,
    ...(before.uuids.length > 0 ? { uuids: [before.active, ...before.uuids.filter((u) => u !== before.active)].filter((u) => u !== undefined) } : before.selected_count === 0 ? { select_none: true } : {}),
    view: before.module === "develop" ? "develop" : "grid",
  };
  const some = before.selected_count > before.uuids.length ? ` Only the first ${before.uuids.length} of ${before.selected_count} selected photos are named.` : "";
  const names = before.sources.map((s) => s.name ?? s.kind).join(", ") || "something Lightroom does not name";
  return `To go back, call lr_show_photos with ${JSON.stringify(back)}.${source === null ? ` What was open (${names}) can only be opened by the user.` : ""}${some}`;
}

const opened = (o: Open) => ({ module: o.module ?? null, sources: o.sources.map(({ set_path, ...s }) => ({ ...s, ...(set_path !== undefined ? { set: set_path } : {}) })), active: o.active ?? null, selected_count: o.selected_count });

/** What did not go as asked, for the user. */
function problems(r: Shown): string[] {
  return [
    ...(r.selected === false ? ["Lightroom did not hold the selection: look at `after`."] : []),
    ...(r.view_error !== undefined ? [`The view was not changed: ${r.view_error}.`] : []),
    ...(r.zoom_error !== undefined ? [`The zoom was not changed: ${r.zoom_error}.`] : []),
    ...(r.reveal_error !== undefined ? [`The panel was not opened: ${r.reveal_error}.`] : []),
  ];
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
      const detail = { hidden, before: opened(r.before), after: opened(r.after) };
      if (args.uuids !== undefined && (r.shown ?? []).length === 0) {
        const back = r.put_back === true ? "What they had open and selected was put back." : "What they had open could not be put back.";
        const grid = r.to_grid === true ? " The Library now shows the grid." : "";
        throw new ToolError("NOT_SHOWING", `None of these photos can be shown there: a Library filter, a collapsed stack or the open source leaves them out. ${back}${grid} Tell the user; without collection, folder or source the photos are looked for in All Photographs too.`, false, detail);
      }
      const warnings = problems(r);
      const json = {
        ...(r.shown !== undefined ? { shown: r.shown.length, hidden } : {}),
        ...(hidden.length > 0 ? { hidden_note: "collapsed_stack: under the top photo of a closed stack; not_showing: a Library filter hides it, or it is not in what is open." } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        before: detail.before,
        after: detail.after,
        undo: undoOf(r.before),
      };
      return { json, log: { shown: r.shown?.length, hidden: hidden.length, switched: r.switched, revealed: r.revealed, warnings } };
    });
  });
}
