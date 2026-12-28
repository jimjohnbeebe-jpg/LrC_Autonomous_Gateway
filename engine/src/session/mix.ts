// lr_step `from_passes` (issue #407): "take the color from pass 3 and the tone from pass 5" as one new pass. The values
// are the ones the log has for each pass, written as they were, so the per-pass maxima do not apply; clipping, the
// preserved regions, the approval and the undo work as for any pass (step.ts). The projected guardrail is left out: it
// judges one slider at a time from where the photo is now, while a mix goes to values the edit already measured together.
// Masks and the crop are not settings of a pass's log and stay as they are.

import type { PassEntry } from "../log/index.js";
import { ToolError } from "../mcp/errors.js";
import { CAMERA_PROFILE_PARAM, canonicalValuesEqual, type CanonicalSettings, type CanonicalValue } from "../params/index.js";
import type { Change, StepPlan } from "./plan.js";
import type { PassRef } from "./renders.js";
import { roundForSlider } from "./rules.js";

export const MIX_GROUPS = ["color", "tone", "detail", "effects", "lens"] as const;
export type MixGroup = (typeof MIX_GROUPS)[number];
type Photo = PassEntry["target"];
export type MixPart = { pass: PassRef; target?: Photo | undefined; take: MixGroup[] };
export type MixedFrom = { target: Photo; pass: PassRef; take: MixGroup[]; settings: number; note?: string };

const TONE = new Set(["exposure", "contrast", "highlights", "shadows", "whites", "blacks", "texture", "clarity", "dehaze"]);
const COLOR = new Set([CAMERA_PROFILE_PARAM, "temperature", "tint", "vibrance", "saturation", "tone_curve.red", "tone_curve.green", "tone_curve.blue"]);
/** In order: the channel curves are in COLOR, so only the master and parametric curves reach `tone_curve.`. */
const PREFIXES: ReadonlyArray<[string, MixGroup]> = [
  ["hsl.", "color"], ["grading.", "color"], ["calibration.", "color"], ["bw.", "color"],
  ["tone_curve.", "tone"],
  ["sharpening.", "detail"], ["noise.", "detail"],
  ["vignette.", "effects"], ["grain.", "effects"], ["glow.", "effects"],
  ["lens.", "lens"],
];

/** The part of an edit a canonical name belongs to (a test checks that every name has one). */
export function mixGroupOf(name: string): MixGroup | null {
  if (COLOR.has(name)) return "color";
  if (TONE.has(name)) return "tone";
  return PREFIXES.find(([prefix]) => name.startsWith(prefix))?.[1] ?? null;
}

/** The plan of a mix on a photo whose settings are `current`. ToolError: nothing written. */
export function planMix(parts: readonly MixPart[], passes: readonly PassEntry[], photo: Photo, current: Readonly<CanonicalSettings>): { plan: StepPlan; from: MixedFrom[] } {
  const twice = MIX_GROUPS.find((g) => parts.filter((p) => p.take.includes(g)).length > 1);
  if (twice) throw new ToolError("INVALID_ARGUMENTS", `from_passes takes "${twice}" from two passes: name each part once.`, false);
  const plan: StepPlan = { changes: [], clamped: [], refused: [], unchanged: [] };
  const from = parts.map((part): MixedFrom => {
    const { settings, note } = sourceOf(passes, part.target ?? photo, part.pass);
    const wanted = Object.entries(settings).filter(([name]) => part.take.includes(mixGroupOf(name) as MixGroup));
    for (const [name, value] of wanted) {
      const change = changeTo(name, value, current[name] ?? null);
      if (change) plan.changes.push(change);
      else plan.unchanged.push(name);
    }
    return { target: part.target ?? photo, pass: part.pass, take: part.take, settings: wanted.length, ...(note ? { note } : {}) };
  });
  // The profile first: a black-and-white one drops the color sliders, which must not be asked back.
  plan.changes.sort((a, b) => Number(b.name === CAMERA_PROFILE_PARAM) - Number(a.name === CAMERA_PROFILE_PARAM));
  return { plan, from };
}

function changeTo(name: string, value: CanonicalValue, before: CanonicalValue | null): Change | null {
  if (canonicalValuesEqual(before ?? undefined, value)) return null;
  const delta = typeof before === "number" && typeof value === "number" ? roundForSlider(name, value - before) : null;
  return { name, before, requested: value, after: value, delta };
}

function sourceOf(passes: readonly PassEntry[], target: Photo, pass: PassRef): { settings: CanonicalSettings; note?: string } {
  const own = passes.filter((p) => p.target === target);
  if (pass === "original") {
    const first = own.find((p) => p.n === 0);
    if (first) return { settings: first.settings_before };
  }
  const entry = own.findLast((p) => p.n === pass);
  if (!entry) {
    const names = own.length > 0 ? `it has "original" and passes ${own.map((p) => p.n).join(", ")}` : "no pass is recorded for it";
    throw new ToolError("INVALID_ARGUMENTS", `from_passes: ${target === "master" ? "the photo" : `copy ${target}`} has no pass ${pass}: ${names}. Nothing was written and the pass is not used.`, false, { target, pass });
  }
  const undone = entry.guardrail_actions.some((a) => a.kind === "reverted");
  return { settings: entry.settings_after, ...(undone ? { note: `pass ${pass} was undone, so these are the settings from before it` } : {}) };
}

/** What a mix did not take, when the edit has it. */
export function notMixed(passes: readonly PassEntry[], photo: Photo): string | null {
  const has = (kind: PassEntry["kind"]): boolean => passes.some((p) => p.target === photo && p.kind === kind);
  const left = [...(has("mask") ? ["masks"] : []), ...(has("crop") ? ["crop"] : [])];
  return left.length > 0 ? `The photo's ${left.join(" and ")} stayed as they are now: a mix takes sliders, curves and the profile only.` : null;
}
