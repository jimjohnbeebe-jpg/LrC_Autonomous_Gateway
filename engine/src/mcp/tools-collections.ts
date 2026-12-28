// lr_create_collection and lr_add_to_collection (GitHub issue #55, engine 0.17.0, plugin 0.17.0
// Transfer.lua): Automaat's create_collection and add_to_collection, added back. Collections are named
// by id (lr_list_collections), not by name as Automaat did, since two collections in different sets
// may share a name [upstream claim: vendor\automaat\plugin\LightroomMCP.lrplugin\HandlerCollections.lua:
// 70-72 refuses a second one for that reason]. Both write the catalog, so they run between sessions, in
// the session queue, as lr_set_rating does (tools-catalog.ts).

import { MAX_COLLECTION_PHOTOS, filtersOf, searchCriteria, type SearchFilters } from "../library/index.js";
import type { CommandResult } from "../bridge/index.js";
import { UNANSWERED, WRITE_TIMEOUT_MS, mayHaveLanded } from "../sync/target.js";
import { SET_SEPARATOR, findCollection } from "./collection-find.js";
import { ToolError, toToolError } from "./errors.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

/** Transfer.lua came with this plugin. */
export const TRANSFER_PLUGIN = "0.17.0";
/** import_photo's stack_with came with this plugin (issue #139); an older one imports the file unstacked. */
export const IMPORT_STACK_PLUGIN = "1.9.0";

export type CreateCollectionArgs = { name: string; set?: string | undefined };
export type AddToCollectionArgs = { collection_id?: number | undefined; quick_collection?: true | undefined; uuids: string[]; remove?: boolean | undefined };

/** "Set / Subset" as levels, each trimmed; [] for none. */
export const setLevels = (set: string | undefined): string[] => (set === undefined ? [] : set.split(SET_SEPARATOR.trim()).map((s) => s.trim()));

export async function createCollection(ctx: ToolContext, args: CreateCollectionArgs): Promise<ToolOutput> {
  return run(ctx, "lr_create_collection", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_create_collection", TRANSFER_PLUGIN, "it creates collections");
    return sessions.whenIdle("lr_create_collection", async () => {
      const name = args.name.trim();
      const r = await ctx.deps.client.request("create_collection", { name, set_path: setLevels(args.set) }, { timeoutMs: WRITE_TIMEOUT_MS });
      const json = { id: r.local_id, name: r.name, set: r.set_path ?? null, created: r.created, photo_count: r.photo_count };
      return { json, log: { id: r.local_id, created: r.created } };
    });
  });
}

/**
 * What the read-back shows: the photos changed, those already as asked, and those Lightroom did not
 * take. With no read-back (`after_in` absent) nothing is known to have changed, so none are listed as
 * changed or not taken (issue #77: an absent read-back read as empty listed every photo as removed).
 */
function outcome(asked: readonly string[], r: { before_in: string[]; after_in?: string[] | undefined; not_found: string[] }, remove: boolean) {
  const before = new Set(r.before_in);
  const found = asked.filter((u) => !r.not_found.includes(u));
  const unchanged = found.filter((u) => before.has(u) !== remove);
  if (r.after_in === undefined) return { changed: [], unchanged, not_taken: [] };
  const after = new Set(r.after_in);
  const wanted = (u: string): boolean => after.has(u) !== remove;
  return {
    changed: found.filter((u) => before.has(u) === remove && wanted(u)),
    unchanged,
    not_taken: found.filter((u) => before.has(u) === remove && !wanted(u)),
  };
}

/** A write's answer; when none came though Lightroom may still carry the write out, the error says so, with `look`: how to see. */
export async function answered<T>(write: Promise<T>, look: string): Promise<T> {
  try {
    return await write;
  } catch (err) {
    const e = toToolError(err);
    if (!UNANSWERED.has(e.code) || !mayHaveLanded(err)) throw err;
    throw new ToolError(e.code, `${e.message} ${look}`, e.recoverable, { maybe_written: true });
  }
}

/** Issue #374 (QuickCollection.lua). Lightroom gives no list of its members, so nothing is claimed about what was there before. */
async function quickCollection(ctx: ToolContext, uuids: string[], remove: boolean): Promise<ToolOutput> {
  const r = await answered(
    ctx.deps.client.request("quick_collection_photos", { uuids, remove }, { timeoutMs: WRITE_TIMEOUT_MS }),
    "Lightroom may still change the Quick Collection: the user can look at it in the Catalog panel.",
  );
  if (r.write_error !== undefined) throw new ToolError("WRITE_FAILED", `Lightroom raised an error while changing the Quick Collection: ${r.write_error}.`, true, { sent: r.sent, not_found: r.not_found });
  const json = {
    collection: { kind: "quick_collection" },
    [remove ? "removed" : "added"]: { sent: r.sent.length },
    sent: r.sent,
    not_found: r.not_found,
    note: `Lightroom does not tell which of these were ${remove ? "not in" : "already in"} the Quick Collection, so ${remove ? "adding" : "removing"} them again may not put it back exactly. Its content shows with lr_show_photos source quick_collection, when the user wants to see it.`,
  };
  return { json, log: { sent: r.sent.length, not_found: r.not_found.length, returned: r.returned } };
}

/** `queued`: the caller holds the session queue already (tools-favorites.ts). */
export async function addToCollection(ctx: ToolContext, args: AddToCollectionArgs, queued = false): Promise<ToolOutput> {
  return run(ctx, "lr_add_to_collection", args, async () => {
    const remove = args.remove === true;
    if (args.uuids.length > MAX_COLLECTION_PHOTOS) throw new ToolError("BAD_ARGUMENTS", `At most ${MAX_COLLECTION_PHOTOS} photos per call.`, false);
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_add_to_collection", TRANSFER_PLUGIN, "it changes collections");
    const id = args.collection_id;
    const add = async (): Promise<ToolOutput> => {
      if (id === undefined) return quickCollection(ctx, args.uuids, remove);
      const r = await answered(
        ctx.deps.client.request("collection_photos", { collection_id: id, uuids: args.uuids, remove }, { timeoutMs: WRITE_TIMEOUT_MS }),
        "Lightroom may still change the collection: list it again (lr_search_photos with collection_id) to see.",
      );
      const o = outcome(args.uuids, r, remove);
      const doubt = [
        ...(r.write_error !== undefined ? [`Lightroom raised an error while writing: ${r.write_error}.`] : []),
        ...(r.after_in === undefined ? [`Lightroom could not read the collection back${r.after_error !== undefined ? `: ${r.after_error}` : ""}.`] : []),
      ];
      const json = {
        collection: { id: r.collection_id, name: r.name },
        [remove ? "removed" : "added"]: o.changed,
        unchanged: o.unchanged,
        not_found: r.not_found,
        ...(o.not_taken.length > 0 && doubt.length === 0 ? { not_taken: o.not_taken } : {}),
        ...(doubt.length > 0 ? { warning: `${doubt.join(" ")} \`unchanged\` lists the photos already as asked before the call; the others may or may not have changed.` } : {}),
      };
      return { json, log: { changed: o.changed.length, not_found: r.not_found.length, not_taken: o.not_taken.length } };
    };
    return queued ? add() : sessions.whenIdle("lr_add_to_collection", add);
  });
}

// --- Issue #218 row 7 (plugin 1.5.0, CollectionEdit.lua): collections by name, smart collections, delete.

export type CreateSmartArgs = SearchFilters & { name: string; set?: string | undefined };
export type DeleteCollectionArgs = { collection_id?: number | undefined; collection?: string | undefined; collection_set?: string | undefined; delete_contents?: boolean | undefined; confirm: boolean };
/** Reading every collection of a set comes before the write, and the gate alone may take 60 s [inference: the figure]. */
const SET_TIMEOUT_MS = 180000;

export async function createSmartCollection(ctx: ToolContext, args: CreateSmartArgs): Promise<ToolOutput> {
  return run(ctx, "lr_create_smart_collection", args, async () => {
    const criteria = searchCriteria(args);
    if (criteria.length === 0) throw new ToolError("BAD_ARGUMENTS", "Give at least one filter: a smart collection holds the photos that match its rules.", false);
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_create_smart_collection", async () => {
      const r = await ctx.deps.client.request("create_smart_collection", { name: args.name.trim(), set_path: setLevels(args.set), criteria }, { timeoutMs: WRITE_TIMEOUT_MS });
      const undo = `To remove it, call lr_delete_collection with collection_id ${r.local_id} and confirm: true; no photo changes either way.`;
      const json = { id: r.local_id, name: r.name, set: r.set_path ?? null, smart: r.smart, photo_count: r.photo_count, rules: criteria, undo };
      return { json, log: { id: r.local_id, photo_count: r.photo_count } };
    });
  });
}

/** The deleted collection as lr_list_collections lists one, plus what makes it again: `rules` when filters say all of a smart one's description. */
function deletedBefore(b: CommandResult<"delete_collection">["before"]) {
  const filters = b.search_description !== undefined ? filtersOf(b.search_description) : null;
  return {
    id: b.local_id,
    name: b.name,
    set: b.set_path ?? null,
    smart: b.smart,
    photo_count: b.photo_count,
    ...(b.member_uuids !== undefined ? { member_uuids: b.member_uuids, members_truncated: b.members_truncated === true } : {}),
    ...(filters !== null ? { rules: filters } : {}),
    ...(b.search_description !== undefined ? { search_description: b.search_description } : {}),
  };
}

const REMAKE_SMART = "lr_create_smart_collection with the same name and set and the filters in its `rules` (one with only a `search_description` has rules the tools cannot make: remake it in Lightroom)";
const REMAKE = `lr_create_collection with the same name and set, then lr_add_to_collection with its \`member_uuids\`, at most ${MAX_COLLECTION_PHOTOS} a call`;

/** How to make a deleted set and its collections again; the sets in `by_hand` hold no collection or have a "/" in their own name. */
function undoSet(r: CommandResult<"delete_collection_set">): string {
  const byHand = `First ask the user to make these sets in Lightroom, which no tool can (no collection in them, or a "/" in their own name): ${r.by_hand.map((s) => JSON.stringify(s)).join(", ")}.`;
  const each = `To make the collections again, for each entry of \`before.collections\`: ${REMAKE}; a smart one: ${REMAKE_SMART}. A missing set is created with the first collection in it.`;
  const slash = 'A collection whose set has a "/" in a set\'s own name: make it with no set, then lr_edit_collection with move_to its set.';
  const unseen = "A saved web, slideshow, print or book collection in the set would be gone too, without being listed here: no tool can make it again.";
  const some = r.collections.length > 0;
  return [unseen, ...(r.by_hand.length > 0 ? [byHand] : []), ...(some ? [each] : []), ...(some && r.by_hand.length > 0 ? [slash] : [])].join(" ");
}

/** Issue #309: a collection set, with what is in it when delete_contents says so (plugin CollectionTree.lua). */
async function deleteSet(ctx: ToolContext, path: string, contents: boolean): Promise<ToolOutput> {
  const r = await answered(
    ctx.deps.client.request("delete_collection_set", { path, delete_contents: contents }, { timeoutMs: SET_TIMEOUT_MS }),
    "Lightroom may still delete the collection set: lr_list_collections shows what is left.",
  );
  const before = { set: r.path, sets: r.sets, collections: r.collections.map(deletedBefore) };
  const undo = undoSet(r);
  const left = r.remaining;
  if (left === undefined || left.collections.length + left.sets.length > 0) {
    const why = r.write_error !== undefined ? ` Lightroom raised: ${r.write_error}.` : "";
    const all = left !== undefined && left.collections.length === r.collections.length && left.sets.length === r.sets.length;
    const state = all
      ? "the set and everything in it are still there"
      : left === undefined
        ? `what is left could not be read back (${r.after_error ?? "no answer"}): lr_list_collections shows it`
        : `${left.collections.length} of its ${r.collections.length} collections and ${left.sets.length} of ${r.sets.length} sets, itself included, are still there (\`remaining\`); the rest is gone`;
    throw new ToolError("SET_NOT_DELETED", `"${r.path}" was not deleted as asked: ${state}.${why} The photos stay in the catalog.`, false, { before, remaining: left ?? null, undo });
  }
  return { json: { deleted: true, before, photos_note: "The photos stay in the catalog.", undo }, log: { set: r.path, collections: r.collections.length, sets: r.sets.length } };
}

export async function deleteCollection(ctx: ToolContext, args: DeleteCollectionArgs): Promise<ToolOutput> {
  return run(ctx, "lr_delete_collection", args, async () => {
    if (args.confirm !== true) throw new ToolError("CONFIRM_REQUIRED", "lr_delete_collection deletes a collection or a collection set: ask the user, then call again with confirm: true.", false);
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_delete_collection", async () => {
      if (args.collection_set !== undefined) return deleteSet(ctx, args.collection_set, args.delete_contents === true);
      const id = args.collection_id ?? (await findCollection(ctx.deps.client, args.collection ?? "")).local_id;
      const r = await answered(
        ctx.deps.client.request("delete_collection", { collection_id: id }, { timeoutMs: WRITE_TIMEOUT_MS }),
        "Lightroom may still delete the collection: lr_list_collections shows whether it is there.",
      );
      const undo = `To make it again from \`before\`, call ${r.before.smart ? REMAKE_SMART : REMAKE}.`;
      return { json: { deleted: r.deleted, before: deletedBefore(r.before), photos_note: "The photos stay in the catalog.", undo }, log: { id, deleted: r.deleted } };
    });
  });
}
