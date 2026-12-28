import { createHash } from "node:crypto";
import type { SdkSettings } from "./map.js";
import { AS_SHOT_WHITE_BALANCE, WHITE_BALANCE_KEY } from "./preset-keys.js";
import { LR_UNSET, RAW_WHITE_BALANCE_KEYS } from "./pipeline.js";

/**
 * All the Develop settings of a photo as one short text, the same whatever order Lightroom names them in. A raw's As Shot
 * temperature and tint are left out: Lightroom reports none for a photo just imported and adds them later, with no edit of
 * the user's [handle: docs\reports\phase11\DEVELOP-309.md "Run 1", REGION-COLOR-420.md run 1].
 */
export function settingsHash(settings: SdkSettings): string {
  const asShot = settings[WHITE_BALANCE_KEY] === AS_SHOT_WHITE_BALANCE;
  const counted = Object.fromEntries(Object.entries(settings).filter(([key, v]) => !RAW_WHITE_BALANCE_KEYS.includes(key) || !(asShot || v === LR_UNSET)));
  const sorted = (_: string, v: unknown): unknown => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return createHash("sha256").update(JSON.stringify(counted, sorted)).digest("hex");
}
