// Guided Upright (GitHub issue #309, lr_set_upright_guides): the guides as Lightroom stores them, the only place their
// key names are written (rule 03).
//
// EXCEPTION to rule 03 ("the only source of the develop-settings keys is a live getDevelopSettings() dump") for exactly
// three names: UprightFourSegments_1, UprightFourSegments_2 and UprightFourSegments_3 were candidates, now
// verified. No live dump of ours had them; they come from upstream [upstream claim: Automaat/lightroom-mcp@c1cda03,
// plugin\LightroomMCP.lrplugin\UprightGuides.lua segmentKey]. Decided by Jim, 2026-12-24: option A, the candidates may
// be used, marked [unverified] until the issue #309 group 2 Lightroom check has written them on a test photo and read
// them back, and if they are wrong the tool is fixed or dropped [stated: Jim, 2026-12-24, relayed by the session
// "Upstream 2026-12 handover"]. That round trip: all three read back exactly as written, and the four lines came out
// within 0.04 degrees of straight in the render, on a JPEG and on its cropped virtual copy; measured, no y/n asked
// [handle: docs\reports\phase11\DEVELOP-309.md "Run 1", LrC 16.1]. They are not in sdk-keys.lrc15*.json, which hold the dumps' keys only.
//
// The other names are in live dumps: PerspectiveUpright 5, UprightFourSegmentsCount 1, UprightFourSegments_0
// "0.188048475,0.547962382,0.394901797,0.544200627" and UprightTransform_5 (nine numbers,
// here the identity 1,0,0,0,1,0,0,0,1, which corrects nothing, so no real Guided correction is in a dump of ours) on a
// photo in Guided mode
// [handle: docs\reports\phase8\S10\census\s10_20260110-_Z8A0138-DxO_DeepPRIME XD3.dng__995935D6.json]; the Transform
// sliders in sdk-keys.lrc15.json. That a segment is "x1,y1,x2,y2" in 0-1 of the stored photo, before its orientation,
// crop, Transform and lens corrections, and that UprightTransform_5 is the matrix Lightroom computes for Guided, is
// [upstream claim: the same file, header; server\src\tool-contracts.ts set_upright_guides].

import { NO_CROP, photoPoint, withMirrorMapping, type CropFrame } from "./crop-frame.js";
import type { SdkSettings } from "./map.js";
import { MaskError } from "./mask-table.js";

/** A guide: the two ends of a line in 0-1 of the preview the agent sees. */
export type UprightGuide = { x1: number; y1: number; x2: number; y2: number };

/** Guides per photo, and the shortest one as a share of the frame [upstream claim: UprightGuides.lua MIN_GUIDES, MAX_GUIDES, MIN_LENGTH]. */
export const UPRIGHT_LIMITS = { min: 2, max: 4, length: 0.02 } as const;

const MODE = "PerspectiveUpright";
const GUIDED = 5;
const COUNT = "UprightFourSegmentsCount";
const TRANSFORM = "UprightTransform_5";
/** The first is in a live dump; the other three are the header's, verified by a round trip. */
const SEGMENTS = ["UprightFourSegments_0", "UprightFourSegments_1", "UprightFourSegments_2", "UprightFourSegments_3"] as const;
/** The Transform sliders and their neutral value. */
const SLIDERS: Readonly<Record<string, number>> = {
  PerspectiveVertical: 0, PerspectiveHorizontal: 0, PerspectiveRotate: 0, PerspectiveScale: 100, PerspectiveAspect: 0, PerspectiveX: 0, PerspectiveY: 0,
};
/** Lightroom 16's Projection slider (Transform panel) bends the picture too, 0 off [handle: docs\reports\phase11\PARITY-PROBES.md P2]. Guides do not move it, so the write does not watch it. */
const RESHAPE = "ReshapeAmount";
/** 0.01 px on a 10000 px edge [upstream claim: UprightGuides.lua TOLERANCE]. */
const TOLERANCE = 1e-6;

/** Every key the write can change, for the result's `changed`; the crop because Constrain Crop may move it [unverified]. */
export const UPRIGHT_KEYS: readonly string[] = [MODE, COUNT, ...SEGMENTS, TRANSFORM, ...Object.keys(SLIDERS), ...Object.keys(NO_CROP)];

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
  if (frame.refused) throw new MaskError("CROP_FRAME_UNSUPPORTED", `Nothing was written: the guides cannot be placed on this photo because ${frame.refused}.`, { why: frame.refused });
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

/** Whether the stored Upright matrix is the identity: Lightroom's correction is none. */
export function uprightIsNone(sdk: SdkSettings): boolean {
  const m = numbers(sdk[TRANSFORM]);
  return m.length === 9 && m.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) <= TOLERANCE);
}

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

/** The Upright mode, Transform sliders and Projection that already warp the photo, and so the preview guides were read from. */
export function transformOn(sdk: SdkSettings): string[] {
  const off = (key: string, neutral: number): boolean => typeof sdk[key] === "number" && sdk[key] !== neutral;
  // A mode whose matrix is the identity warps nothing [inference].
  return Object.entries({ ...(uprightIsNone(sdk) ? {} : { [MODE]: 0 }), ...SLIDERS, [RESHAPE]: 0 }).filter(([k, neutral]) => off(k, neutral)).map(([k]) => k);
}
