// lr_set_develop_settings beyond one settings object on many photos (GitHub issue #309, group 3; upstream's preview_batch
// and approve_batch [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/batch-review.ts, plugin/LightroomMCP.lrplugin/
// BatchReview.lua], written anew):
//   items        each photo its own settings;
//   dry_run      what the call would change, photo by photo, from reads only, kept as a proposal under a random id;
//   proposal_id  with confirm, exactly that proposal written: once, within PROPOSAL_MS, and not on a photo whose settings
//                named in it, or the write they lead to, are no longer what the dry run showed (`changed_since`),
//                nor in another catalog than the dry run's: a copied catalog has the same photo uuids.
// Proposals live in this engine's memory, so a restart forgets them. The write itself (snapshot, read-back, put-back) is
// writeDevelop in tools-develop.ts.

import { randomUUID } from "node:crypto";
import { LOOK_KEY, differingSettings, type SdkSettings } from "../params/index.js";
import { ToolError, featureUnavailable, originalMissing } from "./errors.js";
import { DECISIONS_PLUGIN, leftOpenOn, leftOpenReason, passthrough, realBudget, writeDevelop, type Approval, type SetDevelopSettingsArgs } from "./tools-develop.js";
import { eachInBudget, type Budget } from "./tools-files.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

const TOOL = "lr_set_develop_settings";
export const MAX_PROPOSALS = 8;
export const PROPOSAL_MS = 30 * 60_000;

type Settings = SetDevelopSettingsArgs["settings"];
export type DevelopItem = { uuid: string; settings: Settings };
export type DevelopReviewArgs = { uuids?: string[] | undefined; settings?: Settings | undefined; items?: DevelopItem[] | undefined; dry_run?: boolean | undefined; proposal_id?: string | undefined; confirm?: boolean | undefined };

/** `sdk`: what the settings write on this photo; `before`: those keys' values the dry run read. */
type Proposed = DevelopItem & { sdk: SdkSettings; before: SdkSettings };
/** `catalog`: the path of the catalog the dry run read. */
type Proposal = { catalog: string; items: Proposed[]; expires: number };

/** Each engine run's proposals, oldest first. */
const proposals = new WeakMap<ToolContext, Map<string, Proposal>>();
const kept = (ctx: ToolContext): Map<string, Proposal> => proposals.get(ctx) ?? proposals.set(ctx, new Map()).get(ctx)!;

function keep(ctx: ToolContext, proposal: Proposal): string {
  const all = kept(ctx);
  while (all.size >= MAX_PROPOSALS) all.delete(all.keys().next().value as string);
  const id = randomUUID();
  all.set(id, proposal);
  return id;
}

/** The proposal, taken out before anything else runs, so that no second call can apply it. */
function take(ctx: ToolContext, id: string): Proposal {
  const all = kept(ctx);
  const found = all.get(id);
  all.delete(id);
  if (found && ctx.now().getTime() < found.expires) return found;
  throw new ToolError("PROPOSAL_UNKNOWN", `There is no proposal ${id} to apply: it was used already, is older than ${PROPOSAL_MS / 60_000} minutes, was pushed out by ${MAX_PROPOSALS} newer ones, or the engine restarted. Nothing was written. Call again with dry_run: true and show the user the new result.`, false);
}

const pick = (settings: SdkSettings, keys: readonly string[]): SdkSettings => Object.fromEntries(keys.filter((k) => k in settings).map((k) => [k, settings[k]]));

/** A setting as a dry run lists it: a profile's table by its name. */
const shown = (key: string, value: unknown): unknown => (key === LOOK_KEY ? ((value as { Name?: unknown } | undefined)?.Name ?? null) : (value ?? null));

export function setDevelop(ctx: ToolContext, args: DevelopReviewArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  if (args.proposal_id !== undefined) return applyProposal(ctx, args, args.proposal_id, budget);
  const items = args.items ?? (args.uuids ?? []).map((uuid) => ({ uuid, settings: args.settings ?? {} }));
  if (args.dry_run === true) return dryRun(ctx, args, items, budget);
  return write(ctx, args, items, budget, args.items ? "call again with the items of the photos in not_yet" : null);
}

/** writeDevelop on `items`; `next` replaces its advice for a call that ran out of time. */
async function write(ctx: ToolContext, args: DevelopReviewArgs, items: DevelopItem[], budget: Budget, next: string | null, approval?: Approval): Promise<ToolOutput> {
  const settings = new Map(items.map((i) => [i.uuid, i.settings]));
  const out = await writeDevelop(ctx, args, items.map((i) => i.uuid), (uuid) => settings.get(uuid) as Settings, budget, approval);
  const left = out.json["not_yet"] as string[] | undefined;
  if (left && next) out.json["next"] = `Time is up for this call: ${next} (${left.length} photos).`;
  return out;
}

async function applyProposal(ctx: ToolContext, args: DevelopReviewArgs, id: string, budget: Budget): Promise<ToolOutput> {
  let proposal: Proposal;
  try {
    proposal = take(ctx, id);
  } catch (err) {
    return run(ctx, TOOL, args, { usesBridge: false }, () => Promise.reject(err));
  }
  const byUuid = new Map(proposal.items.map((i) => [i.uuid, i]));
  const out = await write(ctx, args, proposal.items, budget, null, {
    catalog: proposal.catalog,
    before: (uuid) => (byUuid.get(uuid) as Proposed).before,
    since: (uuid, before, sdk) => {
      const item = byUuid.get(uuid) as Proposed;
      return [...new Set([...differingSettings(item.before, pick(before, Object.keys(item.sdk))), ...differingSettings(item.sdk, sdk)])];
    },
  });
  const left = out.json["not_yet"] as string[] | undefined;
  if (left) {
    // The rest was shown and agreed to as well: the same values under a new id, no longer valid than the first.
    const rest = keep(ctx, { catalog: proposal.catalog, items: left.map((u) => byUuid.get(u) as Proposed), expires: proposal.expires });
    Object.assign(out.json, { proposal_id: rest, next: `Time is up for this call: call again with proposal_id "${rest}" and confirm: true for the other ${left.length} photos of this proposal.` });
  }
  return out;
}

function dryRun(ctx: ToolContext, args: DevelopReviewArgs, items: DevelopItem[], budget: Budget): Promise<ToolOutput> {
  return run(ctx, TOOL, args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, TOOL, DECISIONS_PLUGIN, "it has the set_develop_settings command");
    const hello = ctx.deps.client.hello(); // a stale one is safe: the plugin compares it with the open catalog at the write
    const catalog = hello?.catalog_path;
    if (catalog === undefined) throw featureUnavailable("A dry run", hello, "the plugin did not say which catalog is open, and a proposal is good for one catalog only. Update the plugin, then restart Lightroom.");
    return sessions.whenIdle(TOOL, () => propose(ctx, catalog, items, budget));
  });
}

/** Reads each photo; the ones that would change become the proposal. */
async function propose(ctx: ToolContext, catalog: string, items: DevelopItem[], budget: Budget): Promise<ToolOutput> {
  const settings = new Map(items.map((i) => [i.uuid, i.settings]));
  const changes: Array<Record<string, unknown>> = [];
  const unchanged: string[] = [];
  const proposed: Proposed[] = [];
  const { failed, left } = await eachInBudget(items.map((i) => i.uuid), budget, () => changes, async (uuid) => {
    const item = { uuid, settings: settings.get(uuid) as Settings };
    const { sdk, unranged, now } = await check(ctx, item);
    const before = pick(now, Object.keys(sdk));
    const keys = differingSettings(before, sdk);
    if (keys.length === 0) return void unchanged.push(uuid);
    proposed.push({ ...item, sdk, before });
    changes.push({ uuid, changes: Object.fromEntries(keys.map((k) => [k, { before: shown(k, before[k]), after: shown(k, sdk[k]) }])), ...(unranged.length > 0 ? { unranged } : {}) });
  });
  const refused = failed.map((f) => ({ uuid: f.item, code: f.code, reason: f.message }));
  const id = proposed.length > 0 ? keep(ctx, { catalog, items: proposed, expires: ctx.now().getTime() + PROPOSAL_MS }) : null;
  const next = id
    ? `Nothing was written. Show the user these changes; once they agree, call ${TOOL} with only proposal_id "${id}" and confirm: true, within ${PROPOSAL_MS / 60_000} minutes.`
    : "Nothing was written, and no photo read would change, so there is no proposal.";
  const counts = { change: changes.length, unchanged: unchanged.length, refused: refused.length, not_yet: left.length };
  const json = {
    dry_run: true,
    ...(id ? { proposal_id: id } : {}),
    changes,
    unchanged,
    refused,
    counts,
    ...(left.length > 0 ? { not_yet: left } : {}),
    next: left.length > 0 ? `${next} Time was up before the photos in not_yet were read: they are not in it and need a dry run of their own.` : next,
  };
  return { json, log: { dry_run: true, proposal_id: id, counts } };
}

/** The photo's settings now and what the item would write on it, or the refusal the write would meet. */
async function check(ctx: ToolContext, item: DevelopItem): Promise<{ sdk: SdkSettings; unranged: string[]; now: SdkSettings }> {
  const { client, map } = ctx.deps;
  const open = leftOpenOn(ctx, item.uuid);
  if (open) throw new ToolError("SESSION_LEFT_OPEN", leftOpenReason(open.session_id), false, { session_id: open.session_id });
  const missing = originalMissing(await client.request("get_context", { photo_uuid: item.uuid }));
  if (missing) throw missing;
  const now = (await client.request("get_settings", { photo_uuid: item.uuid })).settings;
  const { sdk, unranged } = passthrough(map, item.settings, now, client.hello());
  return { sdk, unranged, now };
}
