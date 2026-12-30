// lr_publish_collection (GitHub issue #377): one published collection sent to its service, in two calls. The first shows
// what would go: the service, the collection and every photo waiting. The second, after the user's yes, publishes if the
// waiting photos are still the same, then reads the status again and names those still waiting. The plugin refuses while
// the user has not turned publishing on (PublishNow.lua). Lightroom does the sending; the engine opens no connection (PRD NFR-4).

import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { CommandResult } from "../bridge/index.js";
import { CALL_BUDGET_MS, CATALOG_READ_TIMEOUT_MS } from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { callCancelled } from "./call-context.js";
import { ToolError } from "./errors.js";
import { answered } from "./tools-collections.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

const TOOL = "lr_publish_collection";
export const PUBLISH_PROPOSAL_MINUTES = 30;
/** The photos listed in an answer; the counts are always of all of them. */
export const MAX_LISTED = 100;
const PAGE = 200;
/** How often the plugin is asked whether the publish has ended [inference: the figure]; the tests ask faster. */
export const PUBLISH_TIMING = { pollMs: 1000, budgetMs: CALL_BUDGET_MS };

export type PublishArgs = { service_id?: number | undefined; collection_id?: number | undefined; proposal_id?: string | undefined; confirm?: boolean | undefined };
type Ids = { service_id: number; collection_id: number };
type Row = NonNullable<CommandResult<"get_publish_status">["photos"]>[number];
type Waiting = { uuid: string; filename?: string | undefined; status: "never_published" | "edited" };
type Seen = { waiting: Waiting[]; removed: string[]; unchanged: number; unavailable: number };
type Proposal = Ids & { catalog: string | undefined; service: string | null; collection: string | null; waiting: string[]; removed: string[]; expires: number };

const proposals = new WeakMap<ToolContext, Map<string, Proposal>>();
const kept = (ctx: ToolContext): Map<string, Proposal> => proposals.get(ctx) ?? proposals.set(ctx, new Map()).get(ctx)!;
const catalogOf = (ctx: ToolContext): string | undefined => ctx.deps.client.hello()?.catalog_path;
/** An edited photo and one never sent go differently, so a change of status is a change too. */
const keys = (w: readonly Waiting[]): string[] => w.map((p) => `${p.uuid} ${p.status}`).sort();

const isWaiting = (r: Row): r is Row & Waiting => r.uuid !== undefined && (r.status === "never_published" || r.status === "edited");

async function readStatus(ctx: ToolContext, ids: Ids): Promise<Seen> {
  const rows: Row[] = [];
  for (let count = 1; rows.length < count; ) {
    const page = await ctx.deps.client.request("get_publish_status", { ...ids, offset: rows.length, limit: PAGE }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    if (rows.length > 0 && page.count !== count) throw new ToolError("COLLECTION_CHANGED", "The collection changed while it was read. Try again.", true);
    count = page.count;
    const got = page.photos ?? [];
    if (got.length === 0 && rows.length < count) throw new ToolError("READ_FAILED", `Lightroom gave ${rows.length} of the collection's ${count} photos.`, true);
    rows.push(...got);
  }
  const waiting = rows.filter(isWaiting).map(({ uuid, filename, status }) => ({ uuid, ...(filename !== undefined ? { filename } : {}), status }));
  const unchanged = rows.filter((r) => r.status === "unchanged").length;
  // The rest could not be read: no status, or a photo that waits without saying which it is.
  const removed = rows.filter((r) => r.status === "removed").map((r) => r.uuid ?? "").sort();
  return { waiting, removed, unchanged, unavailable: rows.length - waiting.length - unchanged - removed.length };
}

const info = (ctx: ToolContext, ids: Ids, location = false) => ctx.deps.client.request("publish_info", { ...ids, ...(location ? { location } : {}) }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
type Info = CommandResult<"publish_info">;

const listed = (photos: readonly Waiting[]) => ({ photos: photos.slice(0, MAX_LISTED), ...(photos.length > MAX_LISTED ? { photos_not_listed: photos.length - MAX_LISTED } : {}) });

/** What the user should know of the photos' GPS positions before they leave the PC. */
function locationNote(i: Info): Record<string, unknown> {
  if (i.location_removed === true) return {};
  const n = i.with_location;
  const unread = i.location_unread ?? 0;
  if (n === undefined || unread > 0) {
    const which = n === undefined ? "any of the waiting photos has" : `${unread} of the waiting photos have`;
    return { ...(n !== undefined ? { with_location: n, location_unread: unread } : {}), location_note: `Lightroom did not say whether ${which} a GPS position${n ? `, and ${n} others have one` : ""}; it may be published with them. Tell the user before they agree.` };
  }
  if (n === 0) return {};
  const sure = i.location_removed === false ? "the service's settings leave it in the files" : "whether the service's settings take it out is not known";
  return { with_location: n, location_note: `${n} of the waiting photos have a GPS position, and ${sure}. Tell the user before they agree.` };
}

function off(): ToolError {
  return new ToolError("PUBLISHING_OFF", 'Publishing is off, so nothing was published. Only the user can turn it on: in Lightroom, File > Plug-in Manager > LrC-AVG, Publishing, "Ask me for each collection". Tell them, then try again.', true);
}

async function propose(ctx: ToolContext, ids: Ids): Promise<ToolOutput> {
  await ctx.deps.ensureBridge();
  const about = await info(ctx, ids, true);
  if (!about.allowed) throw off();
  if (about.run?.state === "running") throw new ToolError("PUBLISH_RUNNING", `Lightroom is still publishing this collection, for ${about.run.seconds} seconds now. lr_get_publish_status shows how far it is.`, true);
  const seen = await readStatus(ctx, ids);
  const by = (status: Waiting["status"]): number => seen.waiting.filter((p) => p.status === status).length;
  const json: Record<string, unknown> = {
    service: about.service ?? null,
    service_plugin: about.plugin_id ?? null,
    collection: about.collection ?? null,
    waiting: seen.waiting.length,
    never_published: by("never_published"),
    edited: by("edited"),
    unchanged: seen.unchanged,
    ...(seen.unavailable > 0 ? { unavailable: seen.unavailable } : {}),
    ...(seen.removed.length > 0
      ? { removed: seen.removed.length, removed_note: `${seen.removed.length} photos were published earlier and are no longer in the collection: publishing may take them off the service. Tell the user before they agree.` }
      : {}),
    ...locationNote(about),
    ...listed(seen.waiting),
  };
  const log = { ...ids, waiting: seen.waiting.length };
  if (seen.unavailable > 0) {
    // Publishing sends the whole collection, so a photo whose status is not known could go along unseen (Greptile, PR #461).
    return { json: { ...json, next: `Lightroom could not read the status of ${seen.unavailable} photos of this collection, so what would be published is not known, and it cannot be published from here. Nothing was published. Try again, or ask the user to publish it in Lightroom.` }, log };
  }
  if (seen.waiting.length === 0) return { json: { ...json, next: "No photo in this collection waits to be published. Nothing was published." }, log };
  const all = kept(ctx);
  // One proposal for a collection: a new one takes the place of the last.
  for (const [k, p] of all) if (p.collection_id === ids.collection_id || p.expires <= ctx.now().getTime()) all.delete(k);
  const id = randomUUID();
  all.set(id, { ...ids, catalog: catalogOf(ctx), service: about.service ?? null, collection: about.collection ?? null, waiting: keys(seen.waiting), removed: seen.removed, expires: ctx.now().getTime() + PUBLISH_PROPOSAL_MINUTES * 60_000 });
  return {
    json: {
      ...json,
      proposal_id: id,
      next: `Nothing was published. Name the service, the collection and the number of photos to the user. Only after their yes for this collection, call ${TOOL} with only proposal_id "${id}" and confirm: true, within ${PUBLISH_PROPOSAL_MINUTES} minutes.`,
    },
    log,
  };
}

async function publish(ctx: ToolContext, id: string, timing: typeof PUBLISH_TIMING): Promise<ToolOutput> {
  const p = kept(ctx).get(id);
  kept(ctx).delete(id); // before anything runs, so that no second call can use it
  if (!p || ctx.now().getTime() >= p.expires) {
    throw new ToolError("PROPOSAL_UNKNOWN", `There is no proposal ${id}: it was used already, a newer one took its place, it is older than ${PUBLISH_PROPOSAL_MINUTES} minutes, or the engine restarted. Nothing was published. Call again with service_id and collection_id, and ask the user again.`, false);
  }
  const ids: Ids = { service_id: p.service_id, collection_id: p.collection_id };
  const sessions = sessionTools(ctx);
  await ctx.deps.ensureBridge();
  await sessions.whenIdle(TOOL, async () => {
    const seen = await readStatus(ctx, ids);
    const now = keys(seen.waiting);
    if (catalogOf(ctx) !== p.catalog) throw new ToolError("WRONG_CATALOG", "Another catalog is open than when the photos were shown. Nothing was published.", false);
    if (seen.unavailable > 0) throw new ToolError("READ_FAILED", `Lightroom could no longer read the status of ${seen.unavailable} photos of this collection. Nothing was published. Call again with service_id and collection_id, and ask the user again.`, true);
    if (seen.removed.join() !== p.removed.join()) throw new ToolError("COLLECTION_CHANGED", "Photos were taken out of this collection, or put back, since the user agreed. Nothing was published. Call again with service_id and collection_id, and ask the user again.", false);
    if (now.join() !== p.waiting.join()) throw new ToolError("COLLECTION_CHANGED", `The photos waiting in this collection are not those the user agreed to: ${p.waiting.length} then, ${now.length} now, or others. Nothing was published. Call again with service_id and collection_id, and ask the user again.`, false);
    await answered(ctx.deps.client.request("publish_now", ids, { timeoutMs: WRITE_TIMEOUT_MS }), "Lightroom may have started publishing all the same: look with lr_get_publish_status before you try again.");
  });
  return outcome(ctx, p, ids, timing);
}

/** Waits for Lightroom to say it is done, as long as one call may take, then reads what still waits. */
async function outcome(ctx: ToolContext, p: Proposal, ids: Ids, timing: typeof PUBLISH_TIMING): Promise<ToolOutput> {
  const until = performance.now() + timing.budgetMs;
  const later = "The publish was started. Read it again with lr_get_publish_status; do not publish again before that.";
  let state: "running" | "finished" | "failed" | "not_known" = "running";
  let seen: Seen;
  try {
    while (state === "running" && performance.now() < until && !callCancelled()) {
      await sleep(timing.pollMs);
      state = (await info(ctx, ids)).run?.state ?? "running";
    }
    seen = await readStatus(ctx, ids);
  } catch (err) {
    return { json: { service: p.service, collection: p.collection, asked: p.waiting.length, state: "not_known", next: `${(err as Error).message} ${later}` }, log: { ...ids, state: "not_known" } };
  }
  const agreed = new Set(p.waiting.map((k) => k.slice(0, k.lastIndexOf(" "))));
  const left = seen.waiting.filter((w) => agreed.has(w.uuid));
  const unread = seen.unavailable > 0 ? `The status of ${seen.unavailable} photos of this collection could not be read, so whether they were published is not known: read it again with lr_get_publish_status.` : "";
  if (unread !== "" && left.length === 0 && state === "finished") state = "not_known"; // no proof that every photo went (Greptile, PR #464)
  const json = {
    service: p.service,
    collection: p.collection,
    asked: agreed.size,
    state,
    still_waiting: left.length,
    ...listed(left),
    ...(seen.unavailable > 0 ? { unavailable: seen.unavailable } : {}),
    next:
      state === "running"
        ? `Lightroom is still publishing. ${later}`
        : left.length > 0
          ? `Lightroom stopped, but the photos listed still wait to be published. It does not say why: ask the user to look at the Publish Services panel in Lightroom.${unread && ` ${unread}`}`
          : unread !== ""
            ? `Lightroom stopped. ${unread} Do not say that all were published.`
          : state === "failed"
            ? "Lightroom reported an error when the publish was started, yet no photo waits any more. Ask the user to look at the Publish Services panel."
            : "Lightroom has marked every photo as published. That is Lightroom's record, not a look at the service.",
  };
  return { json, log: { ...ids, state, asked: agreed.size, still_waiting: left.length } };
}

export function publishCollection(ctx: ToolContext, args: PublishArgs, timing = PUBLISH_TIMING): Promise<ToolOutput> {
  return run(ctx, TOOL, args, () =>
    args.proposal_id !== undefined ? publish(ctx, args.proposal_id, timing) : propose(ctx, { service_id: args.service_id as number, collection_id: args.collection_id as number }),
  );
}
