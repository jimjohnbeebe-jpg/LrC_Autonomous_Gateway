// Moving a Remove spot, its type and its generated variations (GitHub issue #372): what the stored fields of a spot say
// about them, and which move comes next. What one unit of LrDevelopController.moveSelectedSpot is, the SDK reference does
// not say, so nothing here assumes one: a spot is moved one unit each way, where it went is read back, and the rest is
// worked out from that. This also holds on a turned photo, where Lightroom's "right" may not be the stored photo's x [inference].
// Jim's session measured 1/2088 of the width and about 1/1393 of the height on one photo [handle: docs\reports\phase11\SPOTS-372.md
// "Run 3"]; one size on every photo is not known, so it is still measured each time.
//
// The fields: an ellipse's X and Y [handle: docs\reports\phase11\DEVELOP-309\run3\check-d356b32.json, RetouchAreas], a
// painted spot's first dab "d x y", the source's SourceX and OffsetY (same dump), and "fill_method" "firefly" with the two
// "pm_patch_variations" of a generated one [handle: docs\reports\phase8\S10\census\s10__DSC0103.NEF__C3006593.json].

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { unstamped } from "./develop-panels.js";
import type { Point } from "./crop-frame.js";

type Table = Record<string, unknown>;
const table = (v: unknown): Table => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Table) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const point = (x: unknown, y: unknown): Point | null => (typeof x === "number" && typeof y === "number" ? { x, y } : null);

/** setSelectedSpotType's names [handle: LrDevelopController.html setSelectedSpotType, SDK 16.1], by the ones in Lightroom's panel. */
export const SPOT_TYPES = { remove: "heal_patchmatch", heal: "heal", clone: "clone" } as const;
export type SpotType = keyof typeof SPOT_TYPES;
const GENERATED = "firefly";

export const isGenerated = (spot: unknown): boolean => table(spot)["fill_method"] === GENERATED;

/** The dabs of a painted spot, in the order painted; [] for an ellipse. */
function dabs(spot: unknown): Point[] {
  return list(table(spot)["Masks"]).flatMap((m) => {
    const own = table(m);
    return [...list(own["Dabs"]), ...list(own["Gesture"]).flatMap((g) => list(table(g)["Dabs"]))].flatMap((d) => {
      const at = /^d ([-\d.]+) ([-\d.]+)$/.exec(String(d));
      return at ? [{ x: Number(at[1]), y: Number(at[2]) }] : [];
    });
  });
}

/** Where a spot is, in 0-1 of the uncropped photo: an ellipse's centre, or the middle of what was painted; null when it cannot be read. */
export function spotAt(spot: unknown): Point | null {
  const painted = dabs(spot);
  if (painted.length > 0) return { x: painted.reduce((n, p) => n + p.x, 0) / painted.length, y: painted.reduce((n, p) => n + p.y, 0) / painted.length };
  const ellipse = table(list(table(spot)["Masks"])[0]);
  return point(ellipse["X"], ellipse["Y"]);
}

/** Where it copies from; null for a spot that stores no such place. */
export const spotSource = (spot: unknown): Point | null => point(table(spot)["SourceX"], table(spot)["OffsetY"]);

/** How far a spot reaches from spotAt, as a share of the photo, at least; the sheet's cells are cut around it. */
export function spotReach(spot: unknown): number {
  const at = spotAt(spot);
  if (!at) return 0;
  const ellipse = table(list(table(spot)["Masks"])[0]);
  const size = [ellipse["SizeX"], ellipse["SizeY"], ellipse["Radius"]].filter((v): v is number => typeof v === "number");
  return Math.max(0, ...size, ...dabs(spot).map((p) => Math.max(Math.abs(p.x - at.x), Math.abs(p.y - at.y))));
}

const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : typeof v === "object" && v !== null ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Table)[k])])) : v);

/** Names what a spot shows now, the stamp Lightroom renews left out: another variation has another. */
export const spotPrint = (spot: unknown): string => createHash("sha1").update(JSON.stringify(sorted(unstamped([spot])[0]))).digest("hex").slice(0, 12);

/** Whether every spot but `index` is as it was. */
export const othersKept = (before: readonly unknown[], after: readonly unknown[], index: number): boolean =>
  before.length === after.length && isDeepStrictEqual(unstamped(before.filter((_, i) => i !== index - 1)), unstamped(after.filter((_, i) => i !== index - 1)));

/** Units to move a spot: right and down, a negative number left and up. */
export type Units = { right: number; down: number };
/** What one unit right and one unit down did to the stored place. */
export type Response = { right: Point; down: Point };

/** As close as a move has to come, as a share of the photo; or as close as whole units allow. */
export const NEAR = 0.002;
export const distance = (a: Point, b: Point): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
export const reached = (at: Point, to: Point, r: Response): boolean => distance(at, to) <= Math.max(NEAR, ...[r.right, r.down].map((p) => 0.75 * Math.max(Math.abs(p.x), Math.abs(p.y))));

/** The whole units that bring a spot from `at` nearest to `to`; null when the two directions do not span the photo. */
export function unitsTo(at: Point, to: Point, r: Response): Units | null {
  const det = r.right.x * r.down.y - r.down.x * r.right.y;
  const size = Math.hypot(r.right.x, r.right.y) * Math.hypot(r.down.x, r.down.y);
  if (size === 0 || Math.abs(det) < size * 0.1) return null;
  const [dx, dy] = [to.x - at.x, to.y - at.y];
  return { right: Math.round((dx * r.down.y - r.down.x * dy) / det) + 0, down: Math.round((r.right.x * dy - dx * r.right.y) / det) + 0 };
}
