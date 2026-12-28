// Where each region's colour is measured (issue #420): one even patch per region and photo (metrics\patch.ts), chosen by
// lr_set_regions (regions.ts) and kept, so every pass measures the same spot. lr_crop clears the regions with their
// patches. A lens profile correction moves the picture under the patch [inference], so the first render after one was
// switched (by a pass, or by the user in Lightroom) chooses again, before the guard reads it (io.ts render).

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

const plus = (x: Lab, y: Lab, sign: 1 | -1 = 1): Lab => ({ L: x.L + sign * y.L, a: x.a + sign * y.a, b: x.b + sign * y.b });
const rounded = (x: Lab): Lab => ({ L: Math.round(x.L * 100) / 100, a: Math.round(x.a * 100) / 100, b: Math.round(x.b * 100) / 100 });
const labOf = (m: Metrics, label: string): Lab | undefined => m.regions.find((r) => r.label === label)?.lab;

/**
 * `now`, a render just made, measured with patches chosen again when the lens correction changed since they were chosen;
 * `before` is the photo's render before it. The baseline moves so that the drift from it carries over. At one spot the picture
 * may have moved from skin to hair, which reads as a change of colour; a real one shows at the old spot, at the new one, and
 * from the old even patch to the new one. So this render's change is the smallest of the three (Greptile, PR #431), and it is
 * added to the drift there was: a new patch that happens to look like the baseline does not erase that (Greptile, PR #450).
 */
export async function followGeometry<R extends Measured>(regions: readonly Placed[], t: Photo, before: Measured | null, now: R): Promise<R> {
  const geometry = geometryOf(now.settings);
  if (regions.length === 0 || t.patchGeometry === null || t.patchGeometry === geometry) return now;
  const earlier = before && geometryOf(before.settings) === t.patchGeometry ? before : null;
  const chosen = await choosePatches(now.preview, regions.map((r) => r.box));
  regions.forEach((r, i) => (r.patches[t.id] = chosen[i]?.box ?? null));
  const metrics = await measureAgain(now.preview, regionsOf(regions, t));
  const there = earlier ? await measureAgain(earlier.preview, regionsOf(regions, t)) : null;
  for (const r of regions) {
    const base = r.lab_baselines[t.id];
    const [oldNow, newNow] = [labOf(now.metrics, r.label), labOf(metrics, r.label)];
    if (!base || !oldNow || !newNow) continue;
    const [oldBefore, newBefore] = [earlier && labOf(earlier.metrics, r.label), there && labOf(there, r.label)];
    const from = oldBefore ?? base; // without the render before, the change counts from the baseline
    const changes = [plus(oldNow, from, -1), plus(newNow, from, -1), ...(newBefore ? [plus(newNow, newBefore, -1)] : [])];
    const change = changes.reduce((x, y) => (Math.hypot(y.a, y.b) < Math.hypot(x.a, x.b) ? y : x));
    const drift = plus(plus(from, base, -1), change);
    r.lab_baselines[t.id] = rounded(plus(newNow, drift, -1));
  }
  t.patchGeometry = geometry;
  // lr_get_preview answers with the nested preview: it must name the same spots (Greptile, PR #453).
  return { ...now, metrics, preview: { ...now.preview, metrics } };
}

/** A render's metrics with the regions measured where photo `t` measures them now: a pass that chose the patches again compares like with like. */
export const measuredNow = async (regions: readonly Placed[], t: Photo, r: Measured): Promise<Metrics> =>
  regions.length === 0 || t.patchGeometry === null || t.patchGeometry === geometryOf(r.settings) ? r.metrics : measureAgain(r.preview, regionsOf(regions, t));

/** Remember where photo `t` is measured; the function returned puts that back, for a pass that is undone. */
export function keepSpots(regions: readonly Placed[], t: Photo): () => void {
  const geometry = t.patchGeometry;
  const kept = regions.map((r) => [r, r.patches[t.id], r.lab_baselines[t.id]] as const);
  return () => {
    t.patchGeometry = geometry;
    for (const [r, patch, base] of kept) {
      if (patch !== undefined) r.patches[t.id] = patch;
      if (base) r.lab_baselines[t.id] = base;
    }
  };
}
