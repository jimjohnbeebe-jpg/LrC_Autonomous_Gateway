// lr_set_gps (GitHub issue #60, engine 0.15.0; altitude and direction: issue #352). One photo per plugin command
// (plugin\LrC-AVG.lrplugin\Gps.lua), read before and after, only between sessions, as lr_set_rating (tools-catalog.ts).
// Position, altitude and direction are each set, cleared or left alone; `before` is in the tool's own arguments, so
// passing it back puts the photo back. Removing the position also clears an altitude and a direction nobody named: Lightroom
// keeps them otherwise [handle: docs\reports\phase11\METADATA-352-359.md, "Pre-run findings", probe P7].

import { gpsLeft, gpsNotTaken, writeEach, type Gps, type GpsState, type GpsWant } from "../library/index.js";
import type { CommandPayloads } from "../bridge/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { KEYWORD_GPS_PLUGIN, written } from "./tools-catalog.js";
import { needPlugin, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type SetGpsArgs = { uuids: string[]; position?: Gps | undefined; altitude?: number | null | undefined; direction?: number | null | undefined };

/** The plugin's `false` (none) as null; undefined, from an older plugin, stays out. */
const orNull = <T>(wire: T | false): T | null => (wire === false ? null : wire);
type More = { altitude: number | false; direction: number | false } | undefined;
const state = (position: { latitude: number; longitude: number } | false, more: More): GpsState => ({
  position: orNull(position),
  ...(more ? { altitude: orNull(more.altitude), direction: orNull(more.direction) } : {}),
});

function payloadOf(want: GpsWant): Omit<CommandPayloads["set_gps"], "photo_uuid"> {
  const { position, altitude, direction } = want;
  return {
    ...(position === null ? { clear: true as const } : position ? { latitude: position.latitude, longitude: position.longitude } : {}),
    ...(altitude === null ? { clear_altitude: true as const } : altitude !== undefined ? { altitude } : {}),
    ...(direction === null ? { clear_direction: true as const } : direction !== undefined ? { direction } : {}),
  };
}

export async function setGps(ctx: ToolContext, args: SetGpsArgs): Promise<ToolOutput> {
  return run(ctx, "lr_set_gps", args, async () => {
    const want: GpsWant = {
      ...(args.position !== undefined ? { position: args.position } : {}),
      ...(args.altitude !== undefined ? { altitude: args.altitude } : {}),
      ...(args.direction !== undefined ? { direction: args.direction } : {}),
    };
    const more = args.position === null ? { altitude: null, direction: null, ...want } : want;
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_set_gps", KEYWORD_GPS_PLUGIN, "it writes GPS positions");
    return sessions.whenIdle("lr_set_gps", async () => {
      const out = await writeEach<GpsState>(
        args.uuids,
        async (uuid) => {
          const r = await ctx.deps.client.request("set_gps", { photo_uuid: uuid, ...payloadOf(more) }, { timeoutMs: WRITE_TIMEOUT_MS });
          return { uuid: r.uuid, filename: r.filename, write_error: r.write_error, after_error: r.after_error, before: state(r.before, r.before_more), after: r.after === undefined ? undefined : state(r.after, r.after_more) };
        },
        // What was cleared along is asked only of a plugin that knows these two.
        (r) => gpsNotTaken(r.after, r.after.altitude === undefined ? want : more),
        "GPS values",
        "GPS_NOT_TAKEN",
      );
      const photos = out.photos.map((p) => {
        const note = gpsLeft(p.before, p.after, more);
        return note === null ? p : { ...p, note };
      });
      return written({ ...out, photos }, { ...want, undo: "To put a photo back, call lr_set_gps on it with its `before` (position, altitude and direction)." });
    });
  });
}
