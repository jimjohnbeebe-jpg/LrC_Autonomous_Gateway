// lr_edit_collection and lr_list_collections' answer for one collection (GitHub issue #309 group 1; plugin
// CollectionTree.lua edit, CollectionEdit.lua get). A collection keeps its id when it is renamed, moved or given other
// rules [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/HandlerCollections.lua:637-639
// checks it], and so it did on LrC 16.1 [handle: docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24, LrC 16.1].

import type { CommandResult } from "../bridge/index.js";
import { CATALOG_READ_TIMEOUT_MS, filtersOf, rulesMatch, searchCriteria, type SearchFilters } from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { findCollection, fold } from "./collection-find.js";
import { ToolError } from "./errors.js";
import { answered } from "./tools-collections.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

type Named = { collection_id?: number | undefined; collection?: string | undefined };
export type EditCollectionArgs = Named & { new_name?: string | undefined; move_to?: string | undefined; rules?: SearchFilters | undefined };
type Described = CommandResult<"get_collection">;

/** The collection a call names by id or by name, with a smart one's rules. */
async function read(ctx: ToolContext, args: Named): Promise<Described> {
  const id = args.collection_id ?? (await findCollection(ctx.deps.client, args.collection ?? "")).local_id;
  return ctx.deps.client.request("get_collection", { collection_id: id }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
}

/** A smart collection's rules as filters, or as Lightroom keeps them when the filters cannot say all of them. */
function shownRules(c: Described): Record<string, unknown> {
  if (!c.smart) return {};
  const filters = filtersOf(c.search_description);
  return filters !== null ? { editable: true, rules: filters } : { editable: false, search_description: c.search_description ?? null };
}

/** lr_list_collections with collection_id or collection: that one, as the list shows it, and its rules. */
export async function oneCollection(ctx: ToolContext, args: Named): Promise<ToolOutput> {
  const c = await read(ctx, args);
  const entry = { id: c.local_id, name: c.name, set: c.set_path ?? null, smart: c.smart, photo_count: c.photo_count, ...shownRules(c) };
  return { json: { count: 1, offset: 0, returned: 1, has_more: false, collections: [entry] }, log: { count: 1 } };
}

/** Refuses rules for a collection whose present ones could not be put back. */
function checkRules(c: Described): void {
  if (!c.smart) throw new ToolError("NOT_SMART", `"${c.name}" is not a smart collection, so it has no rules; lr_add_to_collection changes its photos.`, false);
  if (filtersOf(c.search_description) !== null) return;
  throw new ToolError(
    "RULES_NOT_EDITABLE",
    `"${c.name}" has rules these filters cannot express, so they could not be put back; nothing was changed. Ask the user to change them in Lightroom.`,
    false,
    { search_description: c.search_description ?? null },
  );
}

/** What `after` does not show as asked. */
function notTaken(args: EditCollectionArgs, criteria: ReturnType<typeof searchCriteria> | null, after: Described): string[] {
  return [
    ...(args.new_name !== undefined && after.name !== args.new_name ? ["name"] : []),
    ...(args.move_to !== undefined && fold(after.set_path ?? "") !== fold(args.move_to) ? ["set"] : []),
    ...(criteria !== null && !rulesMatch(after.search_description, criteria) ? ["rules"] : []),
  ];
}

function undoLine(args: EditCollectionArgs, before: Described): string {
  const back = [
    ...(args.new_name !== undefined && !before.name.includes("/") ? [`new_name ${JSON.stringify(before.name)}`] : []),
    ...(args.move_to !== undefined ? [`move_to ${JSON.stringify(before.set_path ?? "/")}`] : []),
    ...(args.rules !== undefined ? ["the `rules` in `before`"] : []),
  ];
  const slash = args.new_name !== undefined && before.name.includes("/") ? ` Its old name ${JSON.stringify(before.name)} has a "/": only Lightroom can give it back.` : "";
  return `${back.length > 0 ? `To put it back, call lr_edit_collection with collection_id ${before.local_id}, ${back.join(", ")}.` : ""}${slash}`.trim();
}

export async function editCollection(ctx: ToolContext, given: EditCollectionArgs): Promise<ToolOutput> {
  // "/" is the top level, which the plugin takes as ""; an empty move_to is one a client filled in (issue #155), so it moves nothing.
  const args = { ...given, move_to: given.move_to === "/" ? "" : given.move_to || undefined };
  return run(ctx, "lr_edit_collection", given, async () => {
    const criteria = args.rules !== undefined ? searchCriteria(args.rules) : null;
    if (criteria?.length === 0) throw new ToolError("BAD_ARGUMENTS", "Give at least one filter in rules.", false);
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_edit_collection", async () => {
      const now = await read(ctx, args);
      if (criteria !== null) checkRules(now);
      const change = {
        ...(args.new_name !== undefined ? { new_name: args.new_name } : {}),
        ...(args.move_to !== undefined ? { parent_path: args.move_to } : {}),
        ...(criteria !== null ? { criteria, expect_rules: now.search_description } : {}),
      };
      const r = await answered(
        ctx.deps.client.request("edit_collection", { collection_id: now.local_id, ...change }, { timeoutMs: WRITE_TIMEOUT_MS }),
        `Lightroom may still change the collection: lr_list_collections with collection_id ${now.local_id} shows it.`,
      );
      const view = (c: Described) => ({ name: c.name, set: c.set_path ?? null, ...(criteria !== null ? { photo_count: c.photo_count, ...shownRules(c) } : {}) });
      const [before, after, undo] = [view(r.before), r.after ? view(r.after) : null, undoLine(args, r.before)];
      const raised = r.write_error !== undefined ? ` Lightroom raised: ${r.write_error}.` : "";
      if (r.after === undefined) {
        throw new ToolError("EDIT_NOT_CONFIRMED", `The collection could not be read back (${r.after_error ?? "no answer"}), so it may or may not have changed.${raised}`, false, { before, after, undo, maybe_written: true });
      }
      const missed = notTaken(args, criteria, r.after);
      if (missed.length > 0) {
        throw new ToolError("EDIT_NOT_TAKEN", `Lightroom did not take the new ${missed.join(" and ")}: \`after\` is what it read back.${raised}`, false, { not_taken: missed, before, after, undo });
      }
      return { json: { id: now.local_id, before, after, undo, ...(raised ? { warning: raised.trim() } : {}) }, log: { id: now.local_id, changed: Object.keys(change).filter((k) => k !== "expect_rules") } };
    });
  });
}
