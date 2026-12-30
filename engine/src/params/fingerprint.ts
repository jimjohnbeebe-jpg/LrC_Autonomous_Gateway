import { createHash } from "node:crypto";
import type { SdkSettings } from "./map.js";
import { AS_SHOT_WHITE_BALANCE, WHITE_BALANCE_KEY } from "./preset-keys.js";
import { MASK_TABLE_KEY, SETTLING, RECOMPUTED } from "./mask-table.js";
import { LR_UNSET, RAW_WHITE_BALANCE_KEYS } from "./pipeline.js";

const ownInMasks = new Set([...RECOMPUTED, ...SETTLING]);

/**
 * All the Develop settings of a photo as one short text, the same whatever order Lightroom names them in. A raw's As Shot
 * temperature and tint are left out: Lightroom reports none for a photo just imported and adds them later, with no edit of
 * the user's [handle: docs\reports\phase11\DEVELOP-309.md "Run 1", REGION-COLOR-420.md run 1].
 * In the masks, what Lightroom computes and settles by itself once an AI mask is written is left out too (mask-table.ts), so
 * that a sky mask does not read as an edit made after an export. That this was why a photo nobody had touched read as changed
 * once in the QA of 1.11.0 is [inference].
 */
export function settingsHash(settings: SdkSettings): string {
  const asShot = settings[WHITE_BALANCE_KEY] === AS_SHOT_WHITE_BALANCE;
  const counted = Object.fromEntries(Object.entries(settings).filter(([key, v]) => !RAW_WHITE_BALANCE_KEYS.includes(key) || !(asShot || v === LR_UNSET)));
  if (counted[MASK_TABLE_KEY] !== undefined) counted[MASK_TABLE_KEY] = JSON.parse(JSON.stringify(counted[MASK_TABLE_KEY], (key, v: unknown) => (ownInMasks.has(key) ? undefined : v)));
  const sorted = (_: string, v: unknown): unknown => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return createHash("sha256").update(JSON.stringify(counted, sorted)).digest("hex");
}
