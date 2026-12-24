// Guided Upright (GitHub issue #309, lr_set_upright_guides): the guides as Lightroom stores them, the only place their
// key names are written (rule 03).
//
// EXCEPTION to rule 03 ("the only source of the develop-settings keys is a live getDevelopSettings() dump") for exactly
// three names: UprightFourSegments_1, UprightFourSegments_2 and UprightFourSegments_3 are [unverified] candidates. No
// live dump of ours has them; they come from upstream [upstream claim: Automaat/lightroom-mcp@c1cda03,
// plugin\LightroomMCP.lrplugin\UprightGuides.lua segmentKey]. Decided by Jim, 2026-12-24: option A, the candidates may
// be used, marked [unverified] in code and tool text; the issue #309 group 2 Lightroom check writes them on a test
// photo and reads them back before anything merges, and if they are wrong the tool is fixed or dropped [stated: Jim,
// 2026-12-24, relayed by the session "Upstream 2026-12 handover"]. They are not in sdk-keys.lrc15*.json, which hold
// live-dump keys only.
//
// The other names are in live dumps: PerspectiveUpright 5, UprightFourSegmentsCount 1, UprightFourSegments_0
// "0.188048475,0.547962382,0.394901797,0.544200627" and UprightTransform_5 (nine numbers) on a photo in Guided mode
// [handle: docs\reports\phase8\S10\census\s10_20260110-_Z8A0138-DxO_DeepPRIME XD3.dng__995935D6.json]; the Transform
// sliders in sdk-keys.lrc15.json. That a segment is "x1,y1,x2,y2" in 0-1 of the stored photo, before its orientation,
// crop, Transform and lens corrections, and that UprightTransform_5 is the matrix Lightroom computes for Guided, is
// [upstream claim: the same file, header; server\src\tool-contracts.ts set_upright_guides].

import { photoPoint, withMirrorMapping, type CropFrame } from "./crop-frame.js";
import type { SdkSettings } from "./map.js";

/** A guide: the two ends of a line in 0-1 of the preview the agent sees. */
export type UprightGuide = { x1: number; y1: number; x2: number; y2: number };

/** Guides per photo, and the shortest one as a share of the frame [upstream claim: UprightGuides.lua MIN_GUIDES, MAX_GUIDES, MIN_LENGTH]. */
export const UPRIGHT_LIMITS = { min: 2, max: 4, length: 0.02 } as const;

const MODE = "PerspectiveUpright";
const GUIDED = 5;
const COUNT = "UprightFourSegmentsCount";
const TRANSFORM = "UprightTransform_5";
/** The first is in a live dump; the other three are the [unverified] candidates of the header. */
const SEGMENTS = ["UprightFourSegments_0", "UprightFourSegments_1", "UprightFourSegments_2", "UprightFourSegments_3"] as const;
/** The Transform sliders and their neutral value. */
const SLIDERS: Readonly<Record<string, number>> = {
  PerspectiveVertical: 0, PerspectiveHorizontal: 0, PerspectiveRotate: 0, PerspectiveScale: 100, PerspectiveAspect: 0, PerspectiveX: 0, PerspectiveY: 0,
};
/** 0.01 px on a 10000 px edge [upstream claim: UprightGuides.lua TOLERANCE]. */
const TOLERANCE = 1e-6;

/** Every key the write can change, for the result's `changed`. */
export const UPRIGHT_KEYS: readonly string[] = [MODE, COUNT, ...SEGMENTS, TRANSFORM, ...Object.keys(SLIDERS)];

/** What the plugin writes and watches (Upright.lua): the guides with Upright off and the old matrix cleared, then `mode` to choose, then `transform` to wait for. */
export type UprightWrite = { settings: Record<string, string | number>; mode: { param: string; value: number }; transform: string };

/**
 * The write for `guides` on a photo of frame `f`. A mirrored photo is mapped too, which the mask tools refuse: what
 * failed there was the tilt of radials, while each radial that showed lay within about 0.01 of its point in all four
 * mirrored orientations [handle: docs\reports\phase11\MASKS-VERIFY.md "Part 3", run 2], and a guide is two points.
 * Upright's own frame on such a photo is [unverified].
 */
export function uprightWrite(f: CropFrame, guides: readonly UprightGuide[]): UprightWrite {
  const frame = withMirrorMapping(f);
  const settings: Record<string, string | number> = { [MODE]: 0, [COUNT]: guides.length, [TRANSFORM]: "" };
  for (const [i, g] of guides.entries()) {
    const key = SEGMENTS[i];
    if (key === undefined) throw new RangeError(`at most ${SEGMENTS.length} guides`);
    const [a, b] = [photoPoint(frame, { x: g.x1, y: g.y1 }, `guides[${i}] start`), photoPoint(frame, { x: g.x2, y: g.y2 }, `guides[${i}] end`)];
    settings[key] = [a.x, a.y, b.x, b.y].map((v) => v.toFixed(9)).join(",");
  }
  return { settings, mode: { param: MODE, value: GUIDED }, transform: TRANSFORM };
}

const numbers = (v: unknown): number[] => (typeof v === "string" ? v.split(",").map((n) => (n.trim() === "" ? NaN : Number(n))) : []);
const sameSegment = (a: unknown, b: unknown): boolean => {
  const [x, y] = [numbers(a), numbers(b)];
  return x.length === 4 && y.length === 4 && x.every((v, i) => Math.abs(v - (y[i] ?? NaN)) <= TOLERANCE);
};

/** The keys that do not read back as `w` in Guided mode with a computed matrix; [] when the photo has these guides. */
export function uprightNotTaken(w: UprightWrite, now: SdkSettings): string[] {
  const segments = SEGMENTS.filter((k) => k in w.settings && !sameSegment(w.settings[k], now[k]));
  return [
    ...(now[MODE] === GUIDED ? [] : [MODE]),
    ...(now[COUNT] === w.settings[COUNT] ? [] : [COUNT]),
    ...segments,
    ...(numbers(now[TRANSFORM]).length === 9 && numbers(now[TRANSFORM]).every(Number.isFinite) ? [] : [TRANSFORM]),
  ];
}

/** The Upright mode and Transform sliders that already warp the photo, and so the preview guides were read from. */
export function transformOn(sdk: SdkSettings): string[] {
  const off = (key: string, neutral: number): boolean => typeof sdk[key] === "number" && sdk[key] !== neutral;
  return Object.entries({ [MODE]: 0, ...SLIDERS }).filter(([k, neutral]) => off(k, neutral)).map(([k]) => k);
}
