import { createHash } from "node:crypto";
import type { SdkSettings } from "./map.js";

/** All the Develop settings of a photo as one short text, the same whatever order Lightroom names them in. */
export function settingsHash(settings: SdkSettings): string {
  const sorted = (_: string, v: unknown): unknown => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return createHash("sha256").update(JSON.stringify(settings, sorted)).digest("hex");
}
