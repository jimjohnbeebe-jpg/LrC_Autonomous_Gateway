// lr_summarize_develop_settings (GitHub issue #309; upstream's summarize_develop_settings [upstream claim:
// Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/HandlerStyleSummary.lua]): how the user's own photos
// were edited, per camera and ISO bucket (params\settings-summary.ts has the numbers). Reads one photo per pair of
// commands (get_context for camera and ISO, get_settings), within the call budget; writes nothing, so it works at
// any time, as lr_get_metadata raw does. Photos the parameter map refuses (a legacy process version) are in `failed`.

import { summarizeSettings, type SettingsRecord } from "../params/index.js";
import { CALL_BUDGET_MS, CATALOG_READ_TIMEOUT_MS } from "../library/index.js";
import { eachInBudget, type Budget } from "./tools-files.js";
import { run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export const MAX_SUMMARY = 200;
export const DEFAULT_MIN_RATING = 4;
export type SummarizeArgs = { uuids?: string[] | undefined; min_rating?: number | undefined; rating?: number | undefined; virtual_copies?: boolean | undefined; max_photos?: number | undefined };

/** The photos named, or those rated at least min_rating (findPhotos "rating" ">=" [upstream claim: HandlerStyleSummary.lua]); `matched`: how many there are in all. */
async function photosFor(ctx: ToolContext, args: SummarizeArgs): Promise<{ uuids: string[]; matched: number }> {
  const limit = args.max_photos ?? MAX_SUMMARY;
  if (args.uuids) return { uuids: args.uuids.slice(0, limit), matched: args.uuids.length };
  const criteria = [args.rating !== undefined ? { criteria: "rating", operation: "==", value: args.rating } : { criteria: "rating", operation: ">=", value: args.min_rating ?? DEFAULT_MIN_RATING }];
  const r = await ctx.deps.client.request("search_photos", { criteria, offset: 0, limit }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
  return { uuids: r.photos.map((p) => p.uuid).filter((u): u is string => u !== undefined), matched: r.count };
}

/** One photo's record, or null for a virtual copy when those are left out. */
async function readOne(ctx: ToolContext, uuid: string, copies: boolean): Promise<SettingsRecord | null> {
  const photo = await ctx.deps.client.request("get_context", { photo_uuid: uuid });
  if (!copies && photo["is_virtual_copy"] === true) return null;
  const read = ctx.deps.map.fromSdk((await ctx.deps.client.request("get_settings", { photo_uuid: uuid })).settings);
  const { camera, iso, capture_seconds: at } = photo as Record<string, unknown>;
  return { camera: typeof camera === "string" && camera !== "" ? camera : null, iso: typeof iso === "number" ? iso : null, day: typeof at === "number" ? Math.floor(at / 86_400) : null, pipeline: read.pipeline, settings: read.settings };
}

export function summarizeDevelop(ctx: ToolContext, args: SummarizeArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_summarize_develop_settings", args, async () => {
    await ctx.deps.ensureBridge();
    const { uuids, matched } = await photosFor(ctx, args);
    const records: SettingsRecord[] = [];
    let copies = 0;
    const { failed, left } = await eachInBudget(uuids, budget, () => records.length, async (uuid) => {
      const record = await readOne(ctx, uuid, args.virtual_copies !== false);
      if (record) records.push(record);
      else copies++;
    });
    const truncated = records.length + copies < matched;
    const why = [
      ...(left.length > 0 ? [`time was up with ${left.length} photos left`] : []),
      ...(failed.length > 0 ? [`${failed.length} could not be read (\`failed\`)`] : []),
      ...(uuids.length < matched ? [`only the first ${uuids.length} were taken (max_photos)`] : []),
    ];
    const json = {
      matched,
      read: records.length,
      ...(copies > 0 ? { virtual_copies_left_out: copies } : {}),
      truncated,
      ...(truncated ? { note: `These numbers cover ${records.length} of ${matched} photos, not all of them: ${why.join("; ")}.` } : {}),
      groups: summarizeSettings(records),
      failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
    };
    return { json, log: { matched, read: records.length, failed: failed.length, not_read: left.length } };
  });
}
