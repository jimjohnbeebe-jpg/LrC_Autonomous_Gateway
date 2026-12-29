// Settings a newer Lightroom added (issue #348): a photo read on an older one does not hold their keys, and must not
// be written them. Judged by the photo's own read settings, not the version number: the first release with Glow and
// ReshapeAmount is [unverified] beyond their being on 16.1 and absent from the 15.x dumps [handle: docs\reports\phase11\
// SDK16-BASELINE.md "Observed"].

import { differingSettings } from "./map.js";

/** What Glow's canonical names read on an untouched photo [handle: docs\reports\phase11\SDK16-BASELINE.md "Observed"]. */
const ADDED_DEFAULTS: Readonly<Record<string, number>> = {
  "glow.amount": 0,
  "glow.style": 1,
  "glow.range": 50,
  "glow.spread": 50,
  "glow.warmth": 0,
  "glow.direction": 0,
  "glow.directional_softness": 50,
};

/**
 * differingSettings of stored canonical settings (a recipe, a session log) and a fresh read. A record made by an engine
 * or a Lightroom without Glow has none of its names: they differ only once the photo holds other than their defaults.
 */
export function differingFromStored(stored: Readonly<Record<string, unknown>>, now: Readonly<Record<string, unknown>>): string[] {
  return differingSettings(stored, now).filter((name) => name in stored || now[name] !== ADDED_DEFAULTS[name]);
}

const ADDED: ReadonlyArray<[setting: RegExp, feature: string]> = [
  [/^(glow\.|Glow)/, "Glow"],
  [/^ReshapeAmount$/, "Projection"],
];

/**
 * The feature of the first of `requested` that `present` (the photo's read settings) lacks, or null. Both sides use
 * the same names: canonical (FromSdkResult.settings) or SDK keys (getDevelopSettings()).
 */
export function absentFeature(requested: Iterable<string>, present: Readonly<Record<string, unknown>>): string | null {
  for (const name of requested) {
    const added = name in present ? undefined : ADDED.find(([setting]) => setting.test(name));
    if (added) return added[1];
  }
  return null;
}
