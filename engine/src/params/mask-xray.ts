// The mask tables lr_inspect_mask writes on its temporary copy (issue #400): the photo's own masks, none taken out, so
// Lightroom has nothing to compute again; only what is shown, and for the mask looked at its adjustments, differ. Field
// names from mask-table.ts (rule 03).

import { C, CARRIED, LOCAL_PARAMS, M, WHAT, components, computed, type Correction } from "./mask-table.js";
import { newCorrection } from "./mask-ops.js";
import { summarize, type MaskSummary } from "./mask-summary.js";

const EXPOSURE = LOCAL_PARAMS.get("local.exposure")!;

/** "all": every mask hidden; an id: that one hidden, the others as they were. */
export function hideMasks(entries: readonly Correction[], hidden: "all" | string): Correction[] {
  return (structuredClone(entries) as Correction[]).map((e) => (hidden === "all" || e[C.id] === hidden ? { ...e, [C.active]: false } : e));
}

/**
 * Mask `id` alone, with nothing but `ev` stops of exposure at full amount; every other mask hidden. Its own adjustments
 * (each a field whose name begins with "Local": sliders, curves, color grading, swatches) are left out and the sliders
 * written as 0, as a new mask has them (mask-ops.ts newCorrection).
 */
export function onlyMask(entries: readonly Correction[], id: string, ev: number): Correction[] {
  return hideMasks(entries, "all").map((e) => {
    if (e[C.id] !== id) return e;
    const bare = Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith("Local"))) as Correction;
    for (const f of [...CARRIED, ...[...LOCAL_PARAMS.values()].map((p) => p.field)]) bare[f] = 0;
    return { ...bare, [C.refineSaturation]: 100, [EXPOSURE.field]: ev / EXPOSURE.scale, [C.active]: true, [C.amount]: 1 };
  });
}

/** A gradient over the photo's first thousandth: all the rest lies past its end, at full strength (the mask tools take points in 0-1 only). */
const AT_TOP = { zero: { x: 0.5, y: 0 }, full: { x: 0.5, y: 0.001 } };
export const WHOLE_PHOTO = "AVG xray whole photo";

/** Every mask hidden, and a new one over the whole photo with `ev` stops of exposure: what onlyMask's push does to each pixel at full strength. */
export function wholePhoto(entries: readonly Correction[], ev: number): Correction[] {
  const whole = newCorrection("linear", WHOLE_PHOTO, AT_TOP, null, { [EXPOSURE.field]: ev / EXPOSURE.scale }, entries);
  return [...hideMasks(entries, "all"), whole];
}

/** The masks by id, name and kind, for a refusal; the mask itself; and whether each of its AI parts has a result. */
export const maskNames = (entries: readonly Correction[]): Array<Pick<MaskSummary, "id" | "name" | "kind">> => entries.map((e) => summarize(e)).map(({ id, name, kind }) => ({ id, name, kind }));
export const aiPartsComputed = (e: Correction): boolean => components(e).every((m) => m[M.what] !== WHAT.image || computed(m));
