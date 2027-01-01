// Lens Blur, the photo's own Point Color swatches and the Remove tool's spots (GitHub issue #309): how the stored
// Develop settings and LrDevelopController name them, for lr_get_metadata raw, lr_set_lens_blur, lr_edit_point_colors
// and lr_spots. The engine sends every name to the plugin (rule 03); what a write did is judged here, from the stored
// settings before and after it, not from the controller, which "can echo an update that disappears when leaving Develop"
// [upstream claim: Automaat/lightroom-mcp c1cda03, HandlerMaskPointColors.lua saved()].
//
// Names from a live dump: the fields of LensBlur (LensBlur in a Look's Parameters, FocalRange "0 0 100 100"),
// PointColors, RemoveAreas and RetouchAreas (RemoveAreas is the full list of spots, RetouchAreas a subset; SpotType "heal_patchmatch", Opacity 1, fill_method "firefly", the dabs "d x y")
// [handle: docs\reports\phase8\S10\census\s10__DSC0028.NEF__268D3EFD.json, s10_20260906-_OZ80005-Rendered.dng__DDABB6F1.json,
// s10__DSC0103.NEF__C3006593.json, s10_PICT0019.DNG__2E3CFAC0.json]. The controller names are candidates [handle: D:\Developer\LightRoom Classic Dev Kit\
// API Reference\modules\LrDevelopController.html, lensBlurPanel, mixerPanel "PointColors", setLensBlurBokeh], which stored
// field each fills is [upstream claim: HandlerLensBlur.lua SLIDERS]; both [unverified] in Lightroom.

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { SdkSettings } from "./map.js";
import { MAX_SWATCHES, precheckPointColors, type PointColorsOp, type SwatchPatch } from "./mask-point-colors.js";
import { fromController, toController } from "./mask-controller.js";
import { MaskError } from "./mask-table.js";

export const LENS_BLUR_KEY = "LensBlur";
export const GLOBAL_POINT_COLORS_KEY = "PointColors";
const SPOT_KEYS = ["RemoveAreas", "RetouchAreas"] as const;
/** Lightroom re-hashes it on a spot nothing edited [handle: docs\reports\phase8\S10.md "For row 3" item 2]. */
const SPOT_STAMP = "IngestInfo";

type Table = Record<string, unknown>;
const table = (v: unknown): Table => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Table) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const close = (a: unknown, b: unknown, tolerance: number): boolean =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= tolerance : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => close(v, b[i], tolerance)) : isDeepStrictEqual(a, b);

// --- Lens Blur

/** setLensBlurBokeh's names [handle: LrDevelopController.html setLensBlurBokeh, "First supported in version 13.3"]. */
export const BOKEH = ["Circle", "SoapBubble", "Blade", "Ring", "Anamorphic"] as const;
export type FocalRange = { near: number; far: number };
export type LensBlurRequest = {
  active?: boolean | undefined;
  amount?: number | undefined;
  cat_eye?: number | undefined;
  highlights_boost?: number | undefined;
  focal_range?: FocalRange | undefined;
  bokeh?: (typeof BOKEH)[number] | undefined;
};
const ACTIVE = { param: "LensBlurActive", field: "Active" };
const FOCAL = { param: "LensBlurFocalRange", field: "FocalRange" };
/**
 * Where the focus range came from. A range written through the controller keeps 1, as after Lightroom's own choice; one
 * dragged by hand in the panel stores 3. With 1, Lightroom's AI update puts its own range back
 * [handle: docs\reports\phase11\DEVELOP-309.md "Run 3"].
 */
const FOCAL_SOURCE = "FocalRangeSource";
const BY_HAND = 3;
const BLUR_SLIDERS = {
  amount: { param: "LensBlurAmount", field: "BlurAmount" },
  cat_eye: { param: "LensBlurCatEye", field: "CatEyeAmount" },
  highlights_boost: { param: "LensBlurHighlightsBoost", field: "HighlightsBoost" },
} as const;
const SLIDER_NAMES = Object.keys(BLUR_SLIDERS) as Array<keyof typeof BLUR_SLIDERS>;
/** The fields a bokeh style stores [upstream claim: HandlerLensBlur.lua], and what each style stores in them [handle: docs\reports\phase11\DEVELOP-309.md "What each bokeh shape stores", run 3]. */
const BOKEH_FIELDS = ["BokehShape", "BokehShapeDetail", "BokehAspect", "BokehRotation", "SphericalAberration"];
const BOKEH_STORES: Record<(typeof BOKEH)[number], number[]> = { Circle: [0, 0, 0, 0, 0], SoapBubble: [0, 0, 0, 0, 80], Blade: [0, 1, 0, 50, 0], Ring: [1, 3, 0, 0, 25], Anamorphic: [0, 0, -100, 0, 0] };

export type LensBlur = { active: boolean; amount: number | null; cat_eye: number | null; highlights_boost: number | null; focal_range: FocalRange | null; bokeh: (typeof BOKEH)[number] | null; bokeh_shape: number | null };

/** The middle two of FocalRange's four numbers: the near and far edge of what stays sharp [upstream claim: HandlerLensBlur.lua focalRange]. */
function focalRange(v: unknown): FocalRange | null {
  const n = typeof v === "string" ? v.trim().split(/\s+/).map(Number) : [];
  return n.length === 4 && n.every(Number.isFinite) ? { near: n[1] as number, far: n[2] as number } : null;
}

/** The stored Lens Blur, or null for a photo with none. */
export function lensBlurOf(sdk: SdkSettings): LensBlur | null {
  const t = table(sdk[LENS_BLUR_KEY]);
  if (Object.keys(t).length === 0) return null;
  const num = (field: string): number | null => (typeof t[field] === "number" ? t[field] : null);
  return {
    active: t[ACTIVE.field] === true,
    amount: num(BLUR_SLIDERS.amount.field),
    cat_eye: num(BLUR_SLIDERS.cat_eye.field),
    highlights_boost: num(BLUR_SLIDERS.highlights_boost.field),
    focal_range: focalRange(t[FOCAL.field]),
    bokeh: BOKEH.find((b) => BOKEH_FIELDS.every((f, i) => close(num(f), BOKEH_STORES[b][i], 0.001))) ?? null, // no style: not guessed
    bokeh_shape: num("BokehShape"),
  };
}

/** The write that marks the stored focus range as set by hand. */
export const focalByHand = (sdk: SdkSettings): SdkSettings => ({ [LENS_BLUR_KEY]: { ...table(sdk[LENS_BLUR_KEY]), [FOCAL_SOURCE]: BY_HAND } });

/**
 * The digest of the depth layer Lightroom computed for the focus range: it changes once the AI update has rebuilt it.
 * Both names from live getDevelopSettings() reads of 2026-12-24 [handle: docs\reports\phase11\DEVELOP-309.md "Run 3"].
 */
export const depthLayerOf = (sdk: SdkSettings): unknown => table(sdk["DepthMapInfo"])["BaseLayeredDepthInputDigest"];

export type ControllerWrite = { param: string; value: number | boolean | string };

/**
 * The controller writes in order: Lens Blur on first, since the other values need it, and off last when `active` is
 * false. The focus range is "near-80 near far far+80" [upstream claim: HandlerLensBlur.lua Handler.set].
 */
export function lensBlurWrites(a: LensBlurRequest): { writes: ControllerWrite[]; bokeh?: string; off?: ControllerWrite } {
  const writes: ControllerWrite[] = SLIDER_NAMES.filter((k) => a[k] !== undefined).map((k) => ({ param: BLUR_SLIDERS[k].param, value: a[k] as number }));
  if (a.focal_range) {
    const { near, far } = a.focal_range;
    writes.push({ param: FOCAL.param, value: [near - 80, near, far, far + 80].join(" ") });
  }
  if (writes.length > 0 || a.bokeh !== undefined || a.active === true) writes.unshift({ param: ACTIVE.param, value: true });
  return { writes, ...(a.bokeh !== undefined ? { bokeh: a.bokeh } : {}), ...(a.active === false ? { off: { param: ACTIVE.param, value: false } } : {}) };
}

/** The settings asked for that the stored Lens Blur does not hold. The bokeh style is not among them (bokehMoved). */
export function lensBlurMissing(sdk: SdkSettings, a: LensBlurRequest): string[] {
  const byHand = table(sdk[LENS_BLUR_KEY])[FOCAL_SOURCE] === BY_HAND;
  const has = lensBlurOf(sdk);
  const missing = SLIDER_NAMES.filter((k) => a[k] !== undefined && !close(has?.[k], a[k], 0.001)) as string[];
  if (a.focal_range && !(byHand && close(has?.focal_range?.near, a.focal_range.near, 0.001) && close(has?.focal_range?.far, a.focal_range.far, 0.001))) missing.push("focal_range");
  const on = a.active ?? lensBlurWrites(a).writes.length > 0;
  if ((has?.active ?? false) !== on) missing.push("active");
  return missing;
}

/** What the stored Lens Blur holds once the change is in: the plugin waits for it (LensBlur.lua). */
export function lensBlurStored(a: LensBlurRequest): { key: string; fields: Record<string, unknown>; focal?: FocalRange & { field: string } } {
  const fields = Object.fromEntries(SLIDER_NAMES.filter((k) => a[k] !== undefined).map((k) => [BLUR_SLIDERS[k].field, a[k]]));
  return { key: LENS_BLUR_KEY, fields: { ...fields, [ACTIVE.field]: a.active ?? lensBlurWrites(a).writes.length > 0 }, ...(a.focal_range ? { focal: { field: FOCAL.field, ...a.focal_range } } : {}) };
}

/** Whether any stored number of the bokeh changed: what shows that a new style was stored. */
export function bokehMoved(before: SdkSettings, after: SdkSettings): boolean {
  const [b, a] = [table(before[LENS_BLUR_KEY]), table(after[LENS_BLUR_KEY])];
  return BOKEH_FIELDS.some((f) => b[f] !== a[f]);
}

// --- The photo's own Point Color

/** The stored swatches in the tools' names, as lr_list_masks shows a mask's; [] for none. */
export const globalPointColorsOf = (sdk: SdkSettings): SwatchPatch[] => list(sdk[GLOBAL_POINT_COLORS_KEY]).map(fromController);

/** One change as the plugin makes it, refused here when the stored list already rules it out; `count`: the swatches it must find. */
export function globalSwatchRequest(op: PointColorsOp, stored: readonly SwatchPatch[], loose?: LooseSwatch): { param: string; action: PointColorsOp["action"]; index?: number; swatch?: Table; max: number; count: number; tolerance: number; loose?: Table } {
  precheckPointColors(op);
  const refuse = (why: string): never => {
    throw new MaskError("INVALID_ARGUMENTS", why);
  };
  if (op.action === "add" && op.index !== undefined) refuse("add takes no index.");
  if (op.action === "add" && stored.length >= MAX_SWATCHES) refuse(`The photo already has ${stored.length} Point Color swatches, the most it holds.`);
  if ((op.action === "update" || op.action === "delete") && (op.index as number) > stored.length) refuse(`The photo has ${stored.length} Point Color swatches; there is no swatch ${op.index}.`);
  return { param: GLOBAL_POINT_COLORS_KEY, action: op.action, ...(op.index !== undefined ? { index: op.index } : {}), ...(op.swatch ? { swatch: toController(op.swatch) } : {}), max: MAX_SWATCHES, count: stored.length, tolerance: SWATCH_TOLERANCE, ...(loose ? { loose: toController(loose) } : {}) };
}

/**
 * `op` with the swatch's own color as Lightroom stores it, with two decimals: 3.801, 0.3432 and 0.8751 came back as 3.8,
 * 0.34 and 0.88 [handle: docs\reports\phase11\COLOR-MATCH-427.md "Run 2"]. Sent finer, the stored value is up to 0.005 off,
 * over SWATCH_TOLERANCE, and the change would be taken for not stored. So are the shifts and the amount, whose sliders move
 * in steps of 0.01: -0.025 came back as -0.02 in hue and luminance [reported by the certification run with OpenCode, 2027-01-01].
 */
export function roundedSwatch(op: PointColorsOp): PointColorsOp {
  if (!op.swatch) return op;
  const swatch = { ...op.swatch };
  for (const k of ["src_hue", "src_sat", "src_lum", "hue_shift", "sat_scale", "lum_scale", "range_amount"] as const) if (swatch[k] !== undefined) swatch[k] = Math.round(swatch[k] * 100) / 100;
  return { ...op, swatch };
}

/** How far off a field may be stored, for the fields where Lightroom may round (issue #427); the others as SWATCH_TOLERANCE. */
export type LooseSwatch = Pick<SwatchPatch, "src_hue" | "src_sat" | "src_lum">;

/** Well under one step (0.01) of a shift or an amount, so that a one-step change is not taken for none. */
const SWATCH_TOLERANCE = 0.001;
const holds = (has: SwatchPatch | undefined, want: SwatchPatch, loose: LooseSwatch = {}): boolean => has !== undefined && Object.entries(want).every(([k, v]) => v === undefined || close(has[k as keyof SwatchPatch], v, loose[k as keyof LooseSwatch] ?? SWATCH_TOLERANCE));

const same = (a: readonly SwatchPatch[], b: readonly SwatchPatch[]): boolean => a.length === b.length && b.every((w, i) => holds(a[i], w));
const without = (l: readonly SwatchPatch[], i: number): SwatchPatch[] => l.filter((_, j) => j !== i);

/** The 1-based place of the swatch `want` in `after`, every other one being as before; 0 when it is not there. */
export const addedSwatch = (before: readonly SwatchPatch[], after: readonly SwatchPatch[], want: SwatchPatch, loose?: LooseSwatch): number => after.findIndex((w, i) => holds(w, want, loose) && same(without(after, i), before)) + 1;

/** Whether the stored swatches are the ones before with exactly this change made. */
export function pointColorsTook(before: readonly SwatchPatch[], after: readonly SwatchPatch[], op: PointColorsOp, loose?: LooseSwatch): boolean {
  const at = (op.index ?? 0) - 1;
  if (op.action === "clear") return after.length === 0;
  if (op.action === "delete") return same(after, without(before, at));
  if (op.action === "update") return same(after, before.map((w, i) => (i === at ? { ...w, ...op.swatch } : w)));
  return addedSwatch(before, after, op.swatch ?? {}, loose) > 0;
}

// --- Spots

/**
 * A spot as lr_spots and lr_get_metadata show it. `id`: its first mask's MaskID, so that a renumbered list is noticed;
 * `at`: its first brush dab, 0-1 of the photo [inference: the dump's "d x y"].
 */
export type Spot = { index: number; id: string; type: string | null; opacity: number | null; fill?: string; at?: [number, number] };

/** The stored spots: RemoveAreas, or RetouchAreas on a photo that has only that (header). */
export const storedSpots = (sdk: SdkSettings): unknown[] => SPOT_KEYS.map((k) => list(sdk[k])).find((l) => l.length > 0) ?? [];

/** The spots without the stamp Lightroom renews, for every comparison and for what the plugin is told to expect. */
export const unstamped = (spots: readonly unknown[]): Table[] => spots.map((s) => Object.fromEntries(Object.entries(table(s)).filter(([k]) => k !== SPOT_STAMP)));

const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : typeof v === "object" && v !== null ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Table)[k])])) : v);
/** For a spot with no MaskID: a hash of all but the stamp and the opacity, which lr_spots itself changes. */
const spotHash = (t: Table): string => createHash("sha1").update(JSON.stringify(sorted({ ...unstamped([t])[0], Opacity: undefined }))).digest("hex").slice(0, 12);

/** Spots in Lightroom's form: the stored ones, or getAllSpots' list, which holds the same fields [upstream claim: HandlerSpots.lua]. */
export function spotsOf(raw: unknown): Spot[] {
  return list(raw).map((r, i) => {
    const t = table(r);
    const mask = table(list(t["Masks"])[0]);
    // A painted mask holds its dabs itself; an image one under Gesture, after "r ..." and "h ..." entries (header).
    const dabs = [...list(mask["Dabs"]), ...list(table(list(mask["Gesture"])[0])["Dabs"])];
    const dab = dabs.map((d) => String(d).match(/^d ([-\d.]+) ([-\d.]+)$/)).find((m) => m !== null);
    return {
      index: i + 1,
      id: typeof mask["MaskID"] === "string" ? mask["MaskID"] : spotHash(t),
      type: typeof t["SpotType"] === "string" ? t["SpotType"] : null,
      opacity: typeof t["Opacity"] === "number" ? t["Opacity"] : null,
      ...(typeof t["fill_method"] === "string" ? { fill: t["fill_method"] } : {}),
      ...(dab ? { at: [Number(dab[1]), Number(dab[2])] as [number, number] } : {}),
    };
  });
}

/**
 * The only spot type whose opacity is written. The SDK reference lists the types "heal_patchmatch", "heal" and "clone" and
 * says nothing of opacity by type; upstream writes it on "heal" alone [upstream claim: HandlerSpots.lua update].
 */
export const OPACITY_SPOT_TYPE = "heal";
export const spotOpacity = (opacity: number): Table => ({ Opacity: opacity });

/** Whether `after` is `before` with only this change: spot `index` gone, or its opacity as asked and every other spot as it was. */
export function spotsTook(before: readonly unknown[], after: readonly unknown[], index: number, opacity?: number): boolean {
  const others = (l: readonly unknown[]) => unstamped(l.filter((_, i) => i !== index - 1));
  if (opacity === undefined) return isDeepStrictEqual(unstamped(after), others(before));
  return after.length === before.length && isDeepStrictEqual(others(after), others(before)) && close(spotsOf(after)[index - 1]?.opacity, opacity, 0.001);
}
