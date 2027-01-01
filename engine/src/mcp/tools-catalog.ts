// The catalog tools kept from Automaat (PHASE6_PROTOTYPE_PLAN row 2; library\ has the descriptor and
// the write loop): lr_search_photos, lr_get_selected_photos and lr_list_collections read, and run at
// any time, a session open or not: they write nothing and leave the selection alone.
// lr_set_rating and lr_set_keywords write, and run only between sessions, in the session queue
// (SessionManager.whenIdle, as lr_sync_series): no session can begin while they write, and they
// never write while a session does [stated: Jim, 2026-10-02, "Go", decision D3-A of the row's plan].
// Engine 0.15.0 (GitHub issue #60 [stated: Jim, 2026-10-03, "Keyword hierarchy, set_gps"]): keyword
// paths in lr_set_keywords (library\keywords.ts), lr_list_keywords (a read, as above) and lr_set_gps
// (a write, as above), all three needing plugin 0.10.0.

import { pluginVersionAtLeast, type CommandPayloads, type CommandResult } from "../bridge/index.js";
import {
  CALL_BUDGET_MS,
  CATALOG_READ_TIMEOUT_MS,
  DEFAULT_PAGE,
  METADATA_PLUGIN,
  NAMES_PER_SEARCH,
  WHERE_NOTICE,
  WHERE_PLUGIN,
  folderPath,
  keywordKey,
  keywordsNotTaken,
  listing,
  matchNames,
  nameCriteria,
  nameKey,
  normalizeKeyword,
  readEvery,
  searchCriteria,
  stripPhotoExtension,
  writeEach,
  type SearchFilters,
  type WriteResult,
} from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";

import { movedPhoto, sourceFields } from "./active-source.js";
import { callCancelled, type Budget } from "./call-context.js";
import { findCollection } from "./collection-find.js";
import { oneCollection } from "./tools-collection-edit.js";
import { ToolError, toToolError } from "./errors.js";
import { UNDO_MARKS, markWriter, modeOf, type ProtectionMode } from "./fill-mark.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

type Page = { limit?: number | undefined; offset?: number | undefined };
export type SearchPhotosArgs = SearchFilters &
  Page & { file_names?: string[] | undefined; ignore_extension?: boolean | undefined; include_virtual_copies?: boolean | undefined; collection_id?: number | undefined; collection?: string | undefined; folder?: string | undefined; include_subfolders?: boolean | undefined };
export type ListCollectionsArgs = Page & { collection_id?: number | undefined; collection?: string | undefined };
export type ListKeywordsArgs = Page & { query?: string | undefined; refresh?: boolean | undefined; details?: boolean | undefined };
export type SetRatingArgs = { uuids: string[]; rating: number; protection_mode?: ProtectionMode };
export type SetKeywordsArgs = { uuids: string[]; add?: string[] | undefined; remove?: string[] | undefined; replace?: boolean | undefined; confirm?: boolean | undefined };

/** Keyword paths, list_keywords and set_gps came with this plugin (Library.lua, KeywordTree.lua). */
export const KEYWORD_GPS_PLUGIN = "0.10.0";

/** Whether listed photos carry gps and path (issue #139): true, or the notice that says why not. */
function where(ctx: ToolContext): { where: boolean; notice?: string } {
  return pluginVersionAtLeast(ctx.deps.client.hello()?.plugin_version, WHERE_PLUGIN) ? { where: true } : { where: false, notice: WHERE_NOTICE };
}

const UNFILTERED =
  "No filter was given, so every photo in the catalog was searched. Give a filename, keywords, rating, dates, a collection_id or a folder to narrow it.";

/**
 * Refuses before anything is sent when Lightroom runs an older plugin: it has neither new command, it
 * would pass a path "A|B" whole to createKeyword as one top-level name [inference: plugin 0.9.0's
 * Library.lua setKeywords] (what Lightroom makes of the "|" is [unverified]), and it removes a plain
 * name at every level, not only the top-level keyword.
 */
function needKeywordPlugin(ctx: ToolContext, tool: string, why: string): void {
  needPlugin(ctx, tool, KEYWORD_GPS_PLUGIN, why);
}

type SearchPayload = CommandPayloads["search_photos"];
type SearchedPhoto = CommandResult<"search_photos">["photos"][number];

/** file_names (issue #309, library\by-name.ts): every photo whose name contains one of them read, then matched exactly. */
async function byFileNames(ctx: ToolContext, names: string[], how: { copies: boolean; anyExtension: boolean }, search: Omit<SearchPayload, "offset" | "limit">, limit: number, budget: Budget): Promise<ToolOutput> {
  const bare = how.anyExtension ? stripPhotoExtension : (name: string): string => name;
  const found = new Map<string, SearchedPhoto>();
  const start = budget.now();
  let done = 0;
  // Issue #369: a search per NAMES_PER_SEARCH names, at least one a call.
  while (done < names.length && (done === 0 || (budget.now() - start <= budget.ms && !callCancelled()))) {
    const payload = { ...search, criteria: [...search.criteria, nameCriteria(names.slice(done, done + NAMES_PER_SEARCH).map(bare))] };
    const read = (offset: number, size: number) => ctx.deps.client.request("search_photos", { ...payload, offset, limit: size }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    const all = await readEvery(read).catch((err: unknown) => {
      if (toToolError(err).code !== "BAD_REQUEST") throw err; // Library.lua before issue #309 takes no nested union
      throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not know file_names. Restart Lightroom so it loads the current plugin.", false);
    });
    for (const p of all) if (p.uuid !== undefined) found.set(p.uuid, p);
    done = Math.min(names.length, done + NAMES_PER_SEARCH);
  }
  const { photos, by_name } = matchNames(names.slice(0, done), [...found.values()], how.copies, (name) => nameKey(bare(name)));
  const listed = photos.slice(0, limit).map((p) => listing(p, true));
  const more = photos.length > listed.length;
  const left = names.slice(done);
  const notYet = left.length > 0 ? { not_yet: left, next: `${left.length} names were not looked up yet: call again with file_names = not_yet and the same filters.` } : {};
  const json = { count: photos.length, returned: listed.length, has_more: more, by_name, ...notYet, photos: listed, ...(more ? { note: "by_name covers every photo found; photos stops at limit." } : {}) };
  return { json, log: { count: photos.length, returned: listed.length, missing: by_name.missing.length } };
}

export async function searchPhotos(ctx: ToolContext, args: SearchPhotosArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_search_photos", args, async () => {
    await ctx.deps.ensureBridge();
    if (args.folder !== undefined) needPlugin(ctx, "lr_search_photos", METADATA_PLUGIN, "for its folder filter");
    const criteria = searchCriteria(args);
    const offset = args.offset ?? 0;
    const limit = args.limit ?? DEFAULT_PAGE;
    const collectionId = args.collection !== undefined ? (await findCollection(ctx.deps.client, args.collection)).local_id : args.collection_id;
    const inCollection = collectionId !== undefined ? { collection_id: collectionId } : {};
    const inFolder = args.folder !== undefined ? { folder: folderPath(args.folder), include_subfolders: args.include_subfolders === true } : {};
    if (args.file_names !== undefined) return byFileNames(ctx, args.file_names, { copies: args.include_virtual_copies === true, anyExtension: args.ignore_extension === true }, { criteria, ...inCollection, ...inFolder }, limit, budget);
    const res = await ctx.deps.client.request("search_photos", { criteria, ...inCollection, ...inFolder, offset, limit }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    const w = where(ctx);
    const photos = res.photos.map((p) => listing(p, w.where));
    const json = {
      count: res.count,
      offset,
      returned: photos.length,
      has_more: offset + photos.length < res.count,
      photos,
      ...(criteria.length === 0 && collectionId === undefined && args.folder === undefined ? { warning: UNFILTERED } : {}),
      ...(w.notice !== undefined ? { notice: w.notice } : {}),
    };
    return { json, log: { count: res.count, returned: photos.length } };
  });
}

export type SelectedPhotosArgs = Page & { scope?: "selection" | "filmstrip" | undefined };

const UNSETTLED = "Lightroom was still changing the photos on show, or they do not match the Library filter: this list may be wrong. Read it again before you name photos or numbers.";

/** Issue #370 (ViewFilter.lua): the photos on show. Lightroom lists them only while at most one photo is selected. */
async function filmstrip(ctx: ToolContext, args: Page): Promise<ToolOutput> {
  const offset = args.offset ?? 0;
  const { selected_count, ...source } = await sourceFields(ctx);
  const res = await ctx.deps.client.request("get_filmstrip", { offset, limit: args.limit ?? DEFAULT_PAGE }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
  if (res.photos === undefined || res.count === undefined) {
    throw new ToolError("FILMSTRIP_NOT_READABLE", `${res.selected_count} photos are selected, and Lightroom then lists only those. The selection was left alone: ask the user to click one photo, or, when one collection or folder is open, use lr_search_photos with it (that also finds photos a filter hides).`, true, { selected_count: res.selected_count, ...source });
  }
  const w = where(ctx);
  const photos = res.photos.map((p) => listing(p, w.where));
  const more = offset + photos.length < res.count;
  return { json: { scope: "filmstrip", count: res.count, offset, returned: photos.length, has_more: more, selected_count: res.selected_count, ...source, photos, ...(res.unsettled === true ? { filmstrip_note: UNSETTLED } : {}), ...(w.notice !== undefined ? { notice: w.notice } : {}) }, log: { count: res.count, selected: selected_count, unsettled: res.unsettled } };
}

export async function getSelectedPhotos(ctx: ToolContext, args: SelectedPhotosArgs): Promise<ToolOutput> {
  return run(ctx, "lr_get_selected_photos", args, async () => {
    await ctx.deps.ensureBridge();
    if (args.scope === "filmstrip") return filmstrip(ctx, args);
    const res = await ctx.deps.client.request("get_selection", { max: args.limit ?? DEFAULT_PAGE });
    const w = where(ctx);
    const photos = res.photos.map((p) => listing(p, w.where));
    const notice = w.notice !== undefined ? { notice: w.notice } : {};
    const { selected_count: _count, ...source } = await sourceFields(ctx); // `count` says it
    const active = res.photos[0];
    const moved = movedPhoto(ctx, active?.uuid, active?.filename);
    ctx.lastSelection = active?.uuid !== undefined ? { active: active.uuid, photos: new Set(res.photos.flatMap((p) => p.uuid ?? [])) } : null;
    return { json: { count: res.count, returned: photos.length, has_more: photos.length < res.count, ...moved, ...source, photos, ...notice }, log: { count: res.count, active: active?.uuid } };
  });
}

export async function listCollections(ctx: ToolContext, args: ListCollectionsArgs): Promise<ToolOutput> {
  return run(ctx, "lr_list_collections", args, async () => {
    await ctx.deps.ensureBridge();
    if (args.collection_id !== undefined || args.collection !== undefined) return oneCollection(ctx, args);
    const res = await ctx.deps.client.request("list_collections", {}, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    const offset = args.offset ?? 0;
    const page = res.collections.slice(offset, offset + (args.limit ?? DEFAULT_PAGE));
    const collections = page.map((c) => ({ id: c.local_id, name: c.name, set: c.set_path ?? null, smart: c.smart, photo_count: c.photo_count }));
    return { json: { count: res.collections.length, offset, returned: collections.length, has_more: offset + collections.length < res.collections.length, collections }, log: { count: res.collections.length } };
  });
}

export async function listKeywords(ctx: ToolContext, args: ListKeywordsArgs): Promise<ToolOutput> {
  return run(ctx, "lr_list_keywords", args, async () => {
    await ctx.deps.ensureBridge();
    needKeywordPlugin(ctx, "lr_list_keywords", "it reads the keyword tree");
    const offset = args.offset ?? 0;
    const limit = args.limit ?? DEFAULT_PAGE;
    const query = { ...(args.query !== undefined ? { query: args.query } : {}), ...(args.refresh ? { refresh: true } : {}), ...(args.details ? { details: true } : {}) };
    const res = await ctx.deps.client.request("list_keywords", { ...query, offset, limit }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    // An older plugin ignores `details` and answers the paths alone.
    if (args.details && res.details === undefined) throw new ToolError("PLUGIN_TOO_OLD", "Lightroom runs an LrC-AVG plugin that does not know details. Restart Lightroom so it loads the current plugin, or list the keywords without details.", false);
    const returned = res.keywords.length;
    const more = offset + returned < res.count;
    const truncated = `${returned} of ${res.count} keywords from offset ${offset}: call again with offset ${offset + returned}, or narrow with query.`;
    const keywords = res.details ? res.keywords.map((path, i) => ({ path, ...res.details?.[i] })) : res.keywords;
    const json = { count: res.count, offset, returned, has_more: more, keywords, ...(more ? { truncated } : {}), ...(res.cached !== undefined ? { cached: res.cached } : {}) };
    return { json, log: { count: res.count, returned } };
  });
}

/** Issue #218 row 6 (plugin 1.5.0, Folders.lua): the folder tree, paged; a folder's photos are lr_search_photos' `folder`. */
export async function listFolders(ctx: ToolContext, args: Page): Promise<ToolOutput> {
  return run(ctx, "lr_list_folders", args, async () => {
    await ctx.deps.ensureBridge();
    const offset = args.offset ?? 0;
    const res = await ctx.deps.client.request("list_folders", { offset, limit: args.limit ?? DEFAULT_PAGE }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    const returned = res.folders.length;
    return { json: { count: res.count, offset, returned, has_more: offset + returned < res.count, folders: res.folders }, log: { count: res.count, returned } };
  });
}

/**
 * A write tool's answer: how many photos changed, each photo's before and after, and the failures. The tool log
 * also keeps each photo's before and after (`writes`; a failure that read a `before` too, with `after` when there
 * was one), so `npm run shoot:check` can tell from the log whether a chat put every photo back (issues #111, #112).
 */
export function written<T>(out: WriteResult<T>, extra: Record<string, unknown>): ToolOutput {
  const changed = out.photos.filter((p) => p.changed).length;
  const writes = [
    ...out.photos.map((p) => ({ uuid: p.uuid, before: p.before, after: p.after })),
    ...out.failed.filter((f) => "before" in f).map((f) => ({ uuid: f.uuid, before: f.before, ...("after" in f ? { after: f.after } : {}) })),
  ];
  const passed = out.passed_over;
  return {
    json: { ...extra, changed, photos: out.photos, ...(passed ? { passed_over: passed } : {}), failed: out.failed },
    log: { changed, failed: out.failed.length, ...(passed ? { passed_over: passed.length } : {}), writes },
  };
}

export async function setRating(ctx: ToolContext, args: SetRatingArgs): Promise<ToolOutput> {
  return run(ctx, "lr_set_rating", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_set_rating", async () => {
      const out = await writeEach(
        args.uuids,
        markWriter<number>(ctx, args.protection_mode, "rating", args.rating, (uuid) => ctx.deps.client.request("set_rating", { photo_uuid: uuid, rating: args.rating }, { timeoutMs: WRITE_TIMEOUT_MS })),
        (r) => (r.after === args.rating ? null : `Lightroom read back rating ${r.after}, not ${args.rating}.`),
        "rating",
        "RATING_NOT_TAKEN",
      );
      return written(out, { rating: args.rating, ...modeOf(args.protection_mode), undo: UNDO_MARKS });
    });
  });
}

export async function setKeywords(ctx: ToolContext, args: SetKeywordsArgs): Promise<ToolOutput> {
  return run(ctx, "lr_set_keywords", args, async () => {
    const add = (args.add ?? []).map(normalizeKeyword);
    const remove = (args.remove ?? []).map(normalizeKeyword);
    const replace = args.replace === true;
    if (replace && args.confirm !== true) {
      throw new ToolError("CONFIRM_REQUIRED", "replace takes off every keyword the photos hold that is not in add, also those the user typed and people's names. Nothing was written: tell the user which (lr_get_metadata), then call again with confirm: true.", false);
    }
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needKeywordPlugin(ctx, "lr_set_keywords", "for keyword paths and its top-level rule for plain names");
    return sessions.whenIdle("lr_set_keywords", async () => {
      const out = await writeEach(
        args.uuids,
        (uuid) =>
          replace
            ? ctx.deps.client.request("replace_keywords", { photo_uuid: uuid, keywords: add, confirm: true }, { timeoutMs: WRITE_TIMEOUT_MS })
            : ctx.deps.client.request("set_keywords", { photo_uuid: uuid, add, remove }, { timeoutMs: WRITE_TIMEOUT_MS }),
        // With replace every keyword left is named, one the user added meanwhile too: it was not in `before`, so the plugin did not take it off.
        (r) => keywordsNotTaken(r.after, add, replace ? r.after.filter((k) => !add.some((a) => keywordKey(a) === keywordKey(k))) : remove),
        "keywords",
        "KEYWORDS_NOT_TAKEN",
      );
      return written(out, replace ? { replaced_with: add } : { add, remove });
    });
  });
}
