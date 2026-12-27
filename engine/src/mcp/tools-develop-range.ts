// lr_get_develop_range (issue #309; plugin DevelopRange.lua): Lightroom's own min, max and value of one photo's
// sliders beside this engine's static range (params\develop-range.ts). Reads only, between sessions, as the other
// tools that drive LrDevelopController.

import { isBlackAndWhite, pipelineOf, rangeParams } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { ToolError } from "./errors.js";
import { withHeldView } from "./held-view.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

/** Sliders Develop has only in the other treatment; Lightroom answers a range and 0 for them all the same (issue #333). */
const COLOR_ONLY = /^(hsl\.|saturation$|vibrance$)/;
const BLACK_AND_WHITE_ONLY = /^bw\./;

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
      const asked = rangeParams(map, pipeline, args.params);
      const bw = isBlackAndWhite(map.cameraProfiles(), photo.settings, pipeline);
      const off = asked.filter((p) => (bw ? COLOR_ONLY : BLACK_AND_WHITE_ONLY).test(p.name)).map((p) => p.name);
      const wanted = asked.filter((p) => !off.includes(p.name));
      const other = off.length > 0 ? { not_on_this_photo: { sliders: off, reason: `the photo is ${bw ? "black and white" : "in color"}, so these sliders do nothing on it` } } : {};
      if (wanted.length === 0) return { json: { uuid: photo.uuid, pipeline, ranges: {}, differ: [], unknown: {}, ...other }, log: { uuid: photo.uuid, read: 0 } };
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
      return { json: { uuid: photo.uuid, pipeline, ranges, differ, unknown, ...other }, log: { uuid: photo.uuid, read: Object.keys(ranges).length, differ, unknown: Object.keys(unknown) } };
    }));
  });
}
