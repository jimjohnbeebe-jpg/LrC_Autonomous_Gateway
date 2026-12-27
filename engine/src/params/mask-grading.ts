// Color grading inside a mask (GitHub issue #349): the tools' `grading` argument and the 14 local_Colorgrade… values
// that mask_controller writes and reads (mask-controller.ts). The names are candidates under rule 03: the 16.1 SDK
// reference lists them (LrDevelopController.html, introduction), and Lightroom 16.1's controller read all 14 on a
// fresh mask, 0 and Blending 50 [handle: docs\reports\phase11\SDK16-BASELINE.md "Observed"]. Writing them is
// [unverified] until `npm run maskgrade:check` (docs\reports\phase11\MASK-GRADE-349.md). The ranges are the global
// grading.* ones (canonical.ts); that a mask's are the same is [inference].

import { CANONICAL_PARAMS } from "./canonical.js";
import { MaskError } from "./mask-table.js";

export const GRADE_WHEELS = ["shadows", "midtones", "highlights", "global"] as const;
export type Wheel = { hue?: number | undefined; sat?: number | undefined; lum?: number | undefined };
export type Grading = { [K in (typeof GRADE_WHEELS)[number]]?: Wheel | undefined } & { blending?: number | undefined; balance?: number | undefined };

const SDK_WHEELS = { shadows: "Shadow", midtones: "Midtone", highlights: "Highlight", global: "Global" } as const;
const SDK_PARTS = { hue: "Hue", sat: "Sat", lum: "Lum" } as const;

type Field = { path: readonly string[]; param: string; min: number; max: number };
const field = (path: readonly string[], param: string): Field => {
  const spec = CANONICAL_PARAMS.get(`grading.${path.join(".")}`);
  if (spec?.kind !== "number") throw new Error(`no global slider grading.${path.join(".")}`);
  return { path, param, min: spec.min, max: spec.max };
};

/** Every value of a mask's grade: where it sits in `grading`, its local_* name and its range. */
export const GRADE_FIELDS: readonly Field[] = [
  ...GRADE_WHEELS.flatMap((w) => Object.entries(SDK_PARTS).map(([p, sdk]) => field([w, p], `local_Colorgrade${SDK_WHEELS[w]}${sdk}`))),
  field(["blending"], "local_ColorgradeBlending"),
  field(["balance"], "local_ColorgradeBalance"),
];
export const GRADE_PARAMS: readonly string[] = GRADE_FIELDS.map((f) => f.param);

const at = (g: Grading, path: readonly string[]): unknown => path.reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], g);

/** The values as mask_controller sets them: only those given. */
export const gradeValues = (g: Grading): Record<string, number> =>
  Object.fromEntries(GRADE_FIELDS.flatMap((f) => (at(g, f.path) === undefined ? [] : [[f.param, at(g, f.path) as number]])));

/** Refuse an empty grade, or a value that is not a whole number in its range. */
export function checkGrading(g: Grading): void {
  const given = GRADE_FIELDS.filter((f) => at(g, f.path) !== undefined);
  if (given.length === 0) throw new MaskError("INVALID_ARGUMENTS", `grading needs at least one value of ${GRADE_WHEELS.join(", ")} (hue, sat, lum), blending or balance.`);
  for (const f of given) {
    const v = at(g, f.path) as number;
    if (!Number.isInteger(v) || v < f.min || v > f.max) throw new MaskError("OUT_OF_RANGE", `grading.${f.path.join(".")} = ${v} is not a whole number in ${f.min}..${f.max}.`);
  }
}

/** The grade among values read through the controller; undefined when none read as a number (a Lightroom before 16). */
export function gradingOf(values: Readonly<Record<string, unknown>>): Grading | undefined {
  const out: Record<string, unknown> = {};
  for (const f of GRADE_FIELDS) {
    const v = values[f.param];
    if (typeof v !== "number") continue;
    const [first, part] = f.path as [string, string?];
    if (part === undefined) out[first] = v;
    else (out[first] ??= {}), ((out[first] as Record<string, number>)[part] = v);
  }
  return Object.keys(out).length > 0 ? (out as Grading) : undefined;
}

/** The undo of grade writes: each written value's before. */
export const gradeRestore = (values: Readonly<Record<string, unknown>>, written: readonly string[]): Record<string, number> =>
  Object.fromEntries(written.filter((p) => GRADE_PARAMS.includes(p) && typeof values[p] === "number").map((p) => [p, values[p] as number]));
