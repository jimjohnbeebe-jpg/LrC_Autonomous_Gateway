// lr_get_develop_range (issue #309; plugin DevelopRange.lua): Lightroom's own min, max and value of one photo's
// sliders beside this engine's static range (params\develop-range.ts). Reads only, between sessions, as the other
// tools that drive LrDevelopController.

import { pipelineOf, rangeParams } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError } from "./errors.js";
import { withHeldView } from "./held-view.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type DevelopRangeArgs = { uuid?: string | undefined; params?: string[] | undefined };

export function getDevelopRange(ctx: ToolContext, args: DevelopRangeArgs): Promise<ToolOutput> {
  return run(ctx, "lr_get_develop_range", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_get_develop_range", () => withHeldView(ctx, async () => {
      const { client, map } = ctx.deps;
      const photo = await client.request("get_settings", args.uuid === undefined ? {} : { photo_uuid: args.uuid });
      const { pipeline } = pipelineOf(photo.settings);
      if (pipeline === "unknown") throw new ToolError("PIPELINE_UNKNOWN", "This photo is neither a raw nor a rendered photo as this engine knows them, so it has no ranges to compare.", false);
      const wanted = rangeParams(map, pipeline, args.params);
      const r = await client.request("get_develop_range", { photo_uuid: photo.uuid, params: wanted.map(({ name, candidates }) => ({ name, candidates })) }, { timeoutMs: WRITE_TIMEOUT_MS });
      const ours = new Map(wanted.map((p) => [p.name, p]));
      const ranges: Record<string, unknown> = {};
      const unknown: Record<string, string> = {};
      const differ: string[] = [];
      for (const { name, min, max, value, error } of r.ranges) {
        const own = ours.get(name);
        if (!own) continue;
        if (min === undefined || max === undefined || value === undefined) {
          unknown[name] = error ?? "Lightroom reports no range";
          continue;
        }
        if (min !== own.min || max !== own.max) differ.push(name);
        ranges[name] = { min, max, value, ...(min !== own.min || max !== own.max ? { ours: [own.min, own.max] } : {}) };
      }
      return { json: { uuid: photo.uuid, pipeline, ranges, differ, unknown }, log: { uuid: photo.uuid, read: Object.keys(ranges).length, differ, unknown: Object.keys(unknown) } };
    }));
  });
}
