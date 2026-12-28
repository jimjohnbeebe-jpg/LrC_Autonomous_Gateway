// lr_client_favorites (GitHub issue #367): a client's list of favorites to a collection. The first call matches and shows,
// the second makes the collection from what was shown. Names are looked up in the export records first (issue #346: the file
// name of a renamed export says nothing else), then among the catalog's file names. No plugin command is new.

import { randomUUID } from "node:crypto";
import {
  CATALOG_READ_TIMEOUT_MS,
  MAX_FAVORITES,
  MAX_FILE_NAMES,
  expandHome,
  listedNames,
  nameCriteria,
  nameKey,
  readEvery,
  readExportRecords,
  recordedFiles,
  stripPhotoExtension,
  type ListedName,
  type Recorded,
} from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { SET_SEPARATOR, fold } from "./collection-find.js";
import { ToolError, toToolError } from "./errors.js";
import { defaultRecordDir } from "./export-record.js";
import { loggedArgs } from "./logged-args.js";
import { TRANSFER_PLUGIN, addToCollection, answered, setLevels } from "./tools-collections.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

const TOOL = "lr_client_favorites";
export const PROPOSAL_MINUTES = 30;
/** The most proposals kept, the oldest leaving first [inference: the figure]. */
const MAX_PROPOSALS = 10;

export type FavoritesArgs = { list?: string | undefined; collection?: string | undefined; set?: string | undefined; export_folder?: string | undefined; proposal_id?: string | undefined; confirm?: boolean | undefined };
type Proposal = { catalog: string; name: string; set: string | undefined; uuids: string[]; expires: number };
type Photo = { uuid?: string | undefined; filename?: string | undefined; is_virtual_copy?: boolean | undefined };
type Match = { name: string; uuid: string; filename: string | null; by: "record" | "file_name"; file?: string; exported?: string };
type Choice = { uuid: string; filename: string | null; file?: string; exported?: string };

const proposals = new WeakMap<ToolContext, Map<string, Proposal>>();
const kept = (ctx: ToolContext): Map<string, Proposal> => proposals.get(ctx) ?? proposals.set(ctx, new Map()).get(ctx)!;

function openCatalog(ctx: ToolContext): string {
  const path = ctx.deps.client.hello()?.catalog_path;
  if (path) return path;
  throw new ToolError("CATALOG_UNKNOWN", "The plugin did not say which catalog is open, so no export record can be matched to it. Restart Lightroom so it loads the current plugin.", false);
}

/** The catalog's photos, virtual copies too, whose file name holds one of `names`, by uuid. */
async function photosNamed(ctx: ToolContext, names: readonly string[]): Promise<Map<string, Photo>> {
  const found = new Map<string, Photo>();
  for (let i = 0; i < names.length; i += MAX_FILE_NAMES) {
    const criteria = [nameCriteria(names.slice(i, i + MAX_FILE_NAMES))];
    const page = (offset: number, limit: number) => ctx.deps.client.request("search_photos", { criteria, offset, limit }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    for (const p of await readEvery<Photo>(page)) found.set(p.uuid as string, p);
  }
  return found;
}

/** Whether the catalog still holds a photo whose file name is no longer the recorded one. */
async function stillThere(ctx: ToolContext, uuid: string): Promise<boolean> {
  try {
    await ctx.deps.client.request("get_metadata", { photo_uuid: uuid }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    return true;
  } catch (err) {
    if (toToolError(err).code === "UNKNOWN_PHOTO") return false;
    throw err;
  }
}

/** The records' photos for each name, those no longer in the catalog left out. */
async function inCatalog(ctx: ToolContext, recorded: ReadonlyMap<string, Recorded[]>, photos: ReadonlyMap<string, Photo>): Promise<Map<string, Recorded[]>> {
  const there = new Map<string, boolean>();
  for (const r of [...recorded.values()].flat()) if (!there.has(r.uuid)) there.set(r.uuid, photos.has(r.uuid) || (await stillThere(ctx, r.uuid)));
  return new Map([...recorded].map(([name, rs]) => [name, rs.filter((r) => there.get(r.uuid))]));
}

type Matched = { matched: Match[]; ambiguous: Array<{ name: string; photos: Choice[] }>; missing: string[] };

/** One name after another: the records first, then the masters of that file name, whatever the extension. */
async function match(ctx: ToolContext, names: readonly ListedName[], recordsOf: (name: string) => Recorded[]): Promise<Matched> {
  const candidates = (n: ListedName): string[] => [...new Set([n.name, ...n.words])];
  const all = [...new Set(names.flatMap(candidates))];
  const recorded = new Map(all.map((name) => [name, recordsOf(name)]));
  const wanted = all.flatMap((name) => [name, ...(recorded.get(name) ?? []).flatMap((r) => (r.filename !== null ? [r.filename] : []))]);
  const photos = await photosNamed(ctx, [...new Set(wanted.map(stripPhotoExtension))]);
  const live = await inCatalog(ctx, recorded, photos);
  const byStem = new Map<string, Photo[]>();
  for (const p of photos.values()) {
    if (p.is_virtual_copy === true) continue;
    const stem = nameKey(stripPhotoExtension(p.filename as string));
    byStem.set(stem, [...(byStem.get(stem) ?? []), p]);
  }
  const out: Matched = { matched: [], ambiguous: [], missing: [] };
  for (const n of names) {
    const hits = candidates(n).map((name) => {
      const rec = live.get(name) ?? [];
      if (rec.length > 0) return { name, by: "record" as const, photos: rec.map((r): Choice => r) };
      return { name, by: "file_name" as const, photos: (byStem.get(nameKey(stripPhotoExtension(name))) ?? []).map((p): Choice => ({ uuid: p.uuid as string, filename: p.filename ?? null })) };
    });
    // The whole cell's name, else each file name inside it.
    const whole = hits[0]?.photos.length ? hits.slice(0, 1) : hits.slice(1);
    const got = whole.filter((h) => h.photos.length > 0);
    for (const h of got) {
      const [one, ...more] = h.photos;
      if (one && more.length === 0) out.matched.push({ name: h.name, by: h.by, ...one });
      else out.ambiguous.push({ name: h.name, photos: h.photos });
    }
    const lost = whole.filter((h) => h.photos.length === 0).map((h) => h.name);
    out.missing.push(...(whole.length === 0 ? [n.name] : lost));
  }
  return out;
}

/** Refuses a collection of that name and set that holds photos already: the new one would not be what was shown. */
async function refuseFull(ctx: ToolContext, name: string, set: string | undefined): Promise<void> {
  const { collections } = await ctx.deps.client.request("list_collections", {}, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
  const levels = fold(setLevels(set).join(SET_SEPARATOR));
  const there = collections.find((c) => fold(c.name) === fold(name) && fold(c.set_path ?? "") === levels);
  if (!there || (there.photo_count === 0 && !there.smart)) return;
  throw new ToolError("COLLECTION_EXISTS", `There is already a ${there.smart ? "smart " : ""}collection "${there.name}"${there.set_path ? ` in ${there.set_path}` : ""}, with ${there.photo_count} photos. Nothing was written. Choose another name, or add the photos to it with lr_add_to_collection.`, false, { collection_id: there.local_id });
}

async function propose(ctx: ToolContext, args: FavoritesArgs, list: string, collection: string): Promise<ToolOutput> {
  await ctx.deps.ensureBridge();
  needPlugin(ctx, TOOL, TRANSFER_PLUGIN, "it creates collections");
  const { names, passed_over } = listedNames(list);
  if (names.length === 0) throw new ToolError("NO_NAMES", "No file name was found in the list.", false);
  // A message is one entry with many names in it: each may be a photo (Greptile, PR #435).
  const count = new Set(names.flatMap((n) => (n.words.length > 1 ? n.words : [n.name])).map(nameKey)).size;
  if (count > MAX_FAVORITES) throw new ToolError("TOO_MANY_NAMES", `The list has ${count} names; at most ${MAX_FAVORITES} fit in one call. Split it, with a collection for each part.`, false);
  const catalog = openCatalog(ctx);
  await refuseFull(ctx, collection, args.set);
  const { records, unreadable } = await readExportRecords(ctx.deps.exportRecordDir ?? defaultRecordDir());
  const m = await match(ctx, names, recordedFiles(records, catalog, args.export_folder !== undefined ? expandHome(args.export_folder) : undefined));
  const uuids = [...new Set(m.matched.map((x) => x.uuid))];
  let id: string | null = null;
  if (uuids.length > 0) {
    const all = kept(ctx);
    while (all.size >= MAX_PROPOSALS) all.delete(all.keys().next().value as string);
    id = randomUUID();
    all.set(id, { catalog, name: collection, set: args.set, uuids, expires: ctx.now().getTime() + PROPOSAL_MINUTES * 60_000 });
  }
  const json = {
    collection: { name: collection, set: args.set ?? null },
    names: names.length,
    photos: uuids.length,
    ...m,
    ...(passed_over > 0 ? { passed_over } : {}),
    ...(unreadable.length > 0 ? { records_not_read: unreadable } : {}),
    ...(id !== null ? { proposal_id: id } : {}),
    next: id === null ? "No photo was matched, so there is nothing to put in a collection. Nothing was written." : `Nothing was written. Show the user what was matched, what is ambiguous and what is missing; once they agree, call ${TOOL} with only proposal_id "${id}" and confirm: true, within ${PROPOSAL_MINUTES} minutes.`,
  };
  return { json, log: { names: names.length, matched: m.matched.length, ambiguous: m.ambiguous.length, missing: m.missing.length } };
}

/** The proposal, taken out before anything runs, so that no second call can use it. */
function take(ctx: ToolContext, id: string): Proposal {
  const found = kept(ctx).get(id);
  kept(ctx).delete(id);
  if (found && ctx.now().getTime() < found.expires) return found;
  throw new ToolError("PROPOSAL_UNKNOWN", `There is no proposal ${id}: it was used already, is older than ${PROPOSAL_MINUTES} minutes, or the engine restarted. Nothing was written. Call again with the list and the collection's name, and show the user the new result.`, false);
}

/** Lightroom may have been closed and opened with another catalog since the photos were matched. */
function sameCatalog(ctx: ToolContext, p: Proposal, written: string): void {
  if (openCatalog(ctx) !== p.catalog) throw new ToolError("WRONG_CATALOG", `Another catalog is open than when the photos were matched. ${written}`, false);
}

async function create(ctx: ToolContext, id: string): Promise<ToolOutput> {
  const p = take(ctx, id);
  const sessions = sessionTools(ctx);
  await ctx.deps.ensureBridge();
  sameCatalog(ctx, p, "Nothing was written.");
  // One turn in the queue for the name's check, the collection and its photos, so that no other call fills it in between (Greptile, PR #435).
  return sessions.whenIdle(TOOL, () => fill(ctx, p));
}

async function fill(ctx: ToolContext, p: Proposal): Promise<ToolOutput> {
  await refuseFull(ctx, p.name, p.set);
  // Again, after the wait in the queue and that read (Greptile, PR #455).
  sameCatalog(ctx, p, "Nothing was written.");
  const made = await answered(
    ctx.deps.client.request("create_collection", { name: p.name.trim(), set_path: setLevels(p.set) }, { timeoutMs: WRITE_TIMEOUT_MS }),
    "Lightroom may still make the collection: lr_list_collections shows whether it is there.",
  );
  const undo = `To take it back, call lr_delete_collection with collection_id ${made.local_id} and confirm: true; the photos stay in the catalog.`;
  let added: ToolOutput;
  try {
    sameCatalog(ctx, p, "No photo was put into the collection.");
    added = await addToCollection(ctx, { collection_id: made.local_id, uuids: p.uuids }, true);
  } catch (err) {
    const e = toToolError(err);
    throw new ToolError(e.code, `The collection "${made.name}" was made, but putting the photos into it failed: ${e.message}`, e.recoverable, { ...(e.details as object | undefined), collection_id: made.local_id, undo });
  }
  const { collection: _same, ...result } = added.json;
  return { json: { collection: { id: made.local_id, name: made.name, set: made.set_path ?? null }, created: made.created, asked: p.uuids.length, ...result, undo }, log: { id: made.local_id, photos: p.uuids.length } };
}

export function clientFavorites(ctx: ToolContext, args: FavoritesArgs): Promise<ToolOutput> {
  return run(ctx, TOOL, loggedArgs(TOOL, args), () =>
    args.proposal_id !== undefined ? create(ctx, args.proposal_id) : propose(ctx, args, args.list as string, args.collection as string),
  );
}
