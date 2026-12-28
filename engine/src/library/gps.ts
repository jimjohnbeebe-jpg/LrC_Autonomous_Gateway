// lr_set_gps (GitHub issues #60, #352): what a photo's read-back shows Lightroom did not take, and what a new position did
// to an altitude or a direction nobody named. The plugin's side is plugin\LrC-AVG.lrplugin\Gps.lua, the tool mcp\tools-gps.ts.

/** A GPS position in decimal degrees; null for none. */
export type Gps = { latitude: number; longitude: number } | null;
/** A photo's three values, null for none; one the plugin did not send is absent (a plugin older than issue #352). In lr_set_gps's own words, so `before` puts a photo back. */
export type GpsState = { position: Gps; altitude?: number | null | undefined; direction?: number | null | undefined };
/** What a call asks for; what is absent is left alone. */
export type GpsWant = Partial<GpsState>;

/**
 * How far a read-back coordinate may sit from the one written: 1e-5 degrees, about 1 m [inference:
 * the figure; the precision Lightroom keeps is [unverified] until Jim's check].
 */
export const GPS_TOLERANCE = 1e-5;
/** Meters, and degrees of direction, of which Lightroom stores four decimals [handle: https://lrc.mcor.dev/modules/LrPhoto.html setRawMetadata gpsImgDirection] [inference: both figures]. */
const MORE_TOLERANCE = { altitude: 0.01, direction: 0.001 } as const;
const UNIT = { altitude: " m", direction: " degrees" } as const;
type More = keyof typeof UNIT;
const MORE: readonly More[] = ["altitude", "direction"];

const where = (p: Gps): string => (p === null ? "no GPS position" : `(${p.latitude}, ${p.longitude})`);
const shown = (f: More, v: number | null): string => (v === null ? `no ${f}` : `${f} ${v}${UNIT[f]}`);

function placeTaken(after: Gps, want: Gps): boolean {
  const close = (a: number, b: number): boolean => Math.abs(a - b) <= GPS_TOLERANCE;
  return want === null ? after === null : after !== null && close(after.latitude, want.latitude) && close(after.longitude, want.longitude);
}

/** 0 and 360 degrees are one direction. */
function moreTaken(f: More, after: number | null, want: number | null): boolean {
  if (after === null || want === null) return after === want;
  const off = Math.abs(after - want);
  return (f === "direction" ? Math.min(off, 360 - off) : off) <= MORE_TOLERANCE[f];
}

/** What a GPS read-back shows Lightroom did not take, or null. */
export function gpsNotTaken(after: GpsState, want: GpsWant): string | null {
  const wrong: string[] = [];
  if (want.position !== undefined && !placeTaken(after.position, want.position)) wrong.push(`${where(after.position)}, not ${where(want.position)}`);
  for (const f of MORE) {
    const [is, asked] = [after[f], want[f]];
    if (asked === undefined) continue;
    if (is === undefined) return `The LrC-AVG plugin that Lightroom runs is older than this tool and did not write the ${f}. Restart Lightroom, then try again.`;
    if (!moreTaken(f, is, asked)) wrong.push(`${shown(f, is)}, not ${shown(f, asked)}`);
  }
  return wrong.length === 0 ? null : `Lightroom read back ${wrong.join("; ")}.`;
}

/** What became of an altitude or a direction the call did not name when the position changed; null when there is nothing to say. */
export function gpsLeft(before: GpsState, after: GpsState, want: GpsWant): string | null {
  if (want.position === undefined || placeTaken(before.position, after.position)) return null;
  const notes = MORE.flatMap((f) => {
    const [was, is] = [before[f], after[f]];
    if (want[f] !== undefined || was === undefined || is === undefined || (was === null && is === null)) return [];
    if (was !== null && moreTaken(f, is, was)) return [`The photo keeps its ${shown(f, was)}, which belongs to the old position: set or clear it if it no longer fits.`];
    return [`Lightroom changed ${shown(f, was)} to ${shown(f, is)} with the position.`];
  });
  return notes.length === 0 ? null : notes.join(" ");
}
