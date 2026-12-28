// Where each region's colour is measured (issue #420): one even patch per region and photo (metrics\patch.ts), chosen by
// lr_set_regions (regions.ts) and kept, so every pass measures the same spot. lr_crop clears the regions with their
// patches. A lens profile correction moves the picture under the patch [inference], so the first operation after one was
// switched (by a pass, or by the user in Lightroom) chooses again on the photo as it is then. The baseline moves by the
// difference between the two spots on that one render, so the drift so far still counts against max_delta_e.

import type { Lab, Metrics, Region, RegionBox } from "../metrics/index.js";
import type { CanonicalSettings } from "../params/index.js";
import { choosePatches, measureAgain, type RenderedPreview } from "../preview/index.js";

// The parts of types.ts RegionState, Target and Rendered this needs: importing types.ts would close an import cycle through io.ts.
type TargetId = "master" | "A" | "B" | "C"; // types.ts TargetId
type Placed = { label: string; box: RegionBox; lab_baselines: Partial<Record<TargetId, Lab>>; patches: Partial<Record<TargetId, RegionBox | null>> };
type Photo = { id: TargetId; patchGeometry: string | null };
type Measured = { metrics: Metrics; settings: CanonicalSettings; preview: Pick<RenderedPreview, "jpeg" | "measured_from"> };

/** The canonical settings that move pixels; lens.ca_remove shifts colour fringes only [inference]. */
const GEOMETRY = ["lens.corrections_enable", "lens.profile_enable"] as const;

export const geometryOf = (settings: CanonicalSettings): string => JSON.stringify(GEOMETRY.map((k) => settings[k] ?? null));

/** The session's regions as photo `t` measures them. */
export const regionsOf = (regions: readonly Placed[], t: Photo): Region[] => regions.map((r) => ({ label: r.label, box: r.box, patch: r.patches[t.id] ?? undefined }));

const moved = (base: Lab, from: Lab, to: Lab): Lab => {
  const at = (k: keyof Lab): number => Math.round((base[k] + to[k] - from[k]) * 100) / 100;
  return { L: at("L"), a: at("a"), b: at("b") };
};

/** `last`, the render the photo's next operation starts from, measured with patches chosen again when the lens correction changed since they were. */
export async function followGeometry<R extends Measured>(regions: readonly Placed[], t: Photo, last: R): Promise<R> {
  const geometry = geometryOf(last.settings);
  if (regions.length === 0 || t.patchGeometry === null || t.patchGeometry === geometry) return last;
  const chosen = await choosePatches(last.preview, regions.map((r) => r.box));
  const before = new Map(last.metrics.regions.map((r) => [r.label, r.lab]));
  regions.forEach((r, i) => (r.patches[t.id] = chosen[i]?.box ?? null));
  const metrics = await measureAgain(last.preview, regionsOf(regions, t));
  for (const r of regions) {
    const base = r.lab_baselines[t.id];
    const from = before.get(r.label);
    const to = metrics.regions.find((m) => m.label === r.label)?.lab;
    if (base && from && to) r.lab_baselines[t.id] = moved(base, from, to);
  }
  t.patchGeometry = geometry;
  return { ...last, metrics };
}
