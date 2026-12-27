// Which of a photo's masks can go onto other photos, and what Lightroom answered for them there (lr_sync_series
// `masks`, issue #274). Field names from mask-table.ts (rule 03). That a carried people, landscape or luminance mask
// selects the right thing on another photo is [unverified]; a Sky mask did [handle: docs\reports\phase11\BATCH-347.md].

import { uncaptured } from "./mask-combine.js";
import { fresh } from "./mask-copy.js";
import { AI_KINDS, C, M, WHAT, aiError, componentKind, components, computed, isAiKind, newMaskId, newSyncId, type Component, type Correction } from "./mask-table.js";

const nameOf = (e: Correction): string => String(e[C.name] ?? e[C.id]);
const isAiPart = (m: Component): boolean => m[M.what] === WHAT.image;

/** Why mask `e` does not go onto another photo, or null when it does. */
function staysBehind(e: Correction): string | null {
  const odd = uncaptured([e], false);
  if (odd) return odd.why;
  for (const m of components(e)) {
    const kind = componentKind(m);
    if (kind === "brush") return "a brush is painted for this one photo";
    if (kind === "color_range") return "a color range is sampled from this one photo";
    // "ai": 3 + 13, what Lightroom made of one person's entry (mask-table.ts TRUSTED_PAIRS) (Greptile, PR #392).
    if (kind === "ai" || (isAiKind(kind) && AI_KINDS[kind].point)) return "one person's mask needs that person to be found on each photo";
    if (isAiPart(m) && aiError(m) !== null) return "Lightroom found nothing for it on the source photo";
  }
  return null;
}

/** `entries`: the masks to write; `left`: those that stay on the source photo; `ai`: whether Lightroom must compute any. */
export type CarriedMasks = { entries: Correction[]; left: Array<{ name: string; reason: string }>; ai: boolean };

/**
 * A photo's masks as they go onto other photos (lr_sync_series `masks`, issue #274). AI masks lose what Lightroom
 * computed for the source photo (fresh), so a digest read back later is the target's own. Linear and radial masks
 * keep their place in 0-1 of the photo, luminance ranges their tones. A mask with one part that cannot go stays whole.
 */
export function carriedMasks(source: readonly Correction[]): CarriedMasks {
  const out: CarriedMasks = { entries: [], left: [], ai: false };
  for (const e of source) {
    const reason = staysBehind(e);
    if (reason !== null) {
      out.left.push({ name: nameOf(e), reason });
      continue;
    }
    const parts = components(e).map(fresh);
    if (parts.some(isAiPart)) out.ai = true;
    out.entries.push(Object.assign(structuredClone(e) as Correction, { [C.id]: newMaskId(), [C.syncId]: newSyncId(), [C.masks]: parts }));
  }
  return out;
}

/** Lightroom's answer per mask: "made", "waiting" while an AI part has no result, "nothing" when one came back with an ErrorReason. */
export function maskAnswers(entries: readonly Correction[]): Array<{ id: string; name: string; state: "made" | "waiting" | "nothing" }> {
  return entries.map((e) => {
    const ai = components(e).filter(isAiPart);
    const state = ai.some((m) => aiError(m) !== null) ? "nothing" : ai.some((m) => !computed(m)) ? "waiting" : "made";
    return { id: String(e[C.id]), name: nameOf(e), state };
  });
}
