// Which settings Lightroom's Reset left as they were (lr_reset): upstream saw a Reset that raised nothing and kept the
// crop, Upright, the tone sliders and the masks [upstream claim: Automaat/lightroom-mcp 9a658e6, PR #545], whose list
// of checked settings this is, rewritten. White balance, Detail, the lens profile and the camera profile depend on the
// camera or the user's raw defaults, so they are not checked [upstream claim: same].

import { CANONICAL_PARAMS } from "./canonical.js";
import { CROP } from "./crop-frame.js";
import type { SdkSettings } from "./map.js";
import { tableInfo } from "./mask-table.js";

/** SDK keys with no canonical name, and what a Reset puts them at; all in the pinned dumps (tests\reset-check.test.ts). */
const UNNAMED: Readonly<Record<string, number>> = {
  [CROP.left]: 0, [CROP.top]: 0, [CROP.right]: 1, [CROP.bottom]: 1, [CROP.angle]: 0,
  PerspectiveUpright: 0, PerspectiveVertical: 0, PerspectiveHorizontal: 0, PerspectiveRotate: 0,
  PerspectiveScale: 100, PerspectiveAspect: 0, PerspectiveX: 0, PerspectiveY: 0,
};
/**
 * Settings at 0 without raw defaults of the user's own; with them a Reset gives other values, e.g. blacks -5 and
 * whites 15 [handle: docs\reports\phase11\DEVELOP-PARITY\run2\develop_check_2026-10-28T04-13-10-877Z.json, lr_reset].
 */
const SLIDERS = ["exposure", "contrast", "highlights", "shadows", "whites", "blacks", "texture", "clarity", "dehaze", "vibrance", "saturation"];

const CHECKED: ReadonlyArray<[name: string, key: string, zero: number]> = [
  ...Object.entries(UNNAMED).map(([key, zero]): [string, string, number] => [key, key, zero]),
  ...SLIDERS.map((name): [string, string, number] => [name, CANONICAL_PARAMS.get(name)!.sdkKey, 0]),
];

/** The checked keys no canonical name reads, for lr_reset's `changed`. */
export const RESET_UNNAMED_KEYS: readonly string[] = Object.keys(UNNAMED);

/** The checked keys, for the test against the pinned dumps. */
export const RESET_CHECKED_KEYS: readonly string[] = CHECKED.map(([, key]) => key);

/** Whether every checked setting of `sdk` is at its default and it has no mask: such a photo gets a shorter wait (DevelopTools.lua reset `plain`). */
export const resetPlain = (sdk: SdkSettings): boolean => tableInfo(sdk).count === 0 && CHECKED.every(([, key, zero]) => sdk[key] === undefined || sdk[key] === zero);

/**
 * `settings`: each checked setting off its default before and at that same value after, by canonical name or else SDK
 * key. One that moved to another value took the user's raw defaults and counts as reset [upstream claim: 9a658e6]; one
 * that kept its value may be such a default too, so this alone does not say the Reset failed. `masks`: how many masks
 * are left of a photo that had some.
 */
export function resetKept(before: SdkSettings, after: SdkSettings): { settings: string[]; masks: number } {
  const settings = CHECKED.filter(([, key, zero]) => before[key] !== undefined && before[key] !== zero && before[key] === after[key]).map(([name]) => name);
  return { settings, masks: tableInfo(before).count > 0 ? tableInfo(after).count : 0 };
}
