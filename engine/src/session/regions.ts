// lr_set_regions: region boxes measured on every render; `preserve` guards their hue and
// saturation (guardrail.ts regionDrift). No Lightroom call: the regions are measured on the last
// preview of each photo the session edits (the master, or in Variants mode each copy), and a
// preserved region keeps a baseline per photo, since the copies look different, as every region does for its
// median colour (labBaselines: the CIEDE2000 drift each pass reports, issue #396) [handle:
// tests\session-variants-faults.test.ts "measures regions on every copy and keeps a baseline per copy";
// tests\session-region-drift.test.ts].

import { ToolError } from "../mcp/errors.js";
import { boxProblem, type Lab, type Metrics } from "../metrics/index.js";
import { measureAgain } from "../preview/index.js";
import { saveLog } from "./io.js";
import { REGION_PRESERVE } from "./rules.js";
import { MAX_REGIONS, type RegionArgs, type RegionBaseline, type RegionState, type Rendered, type Session, type SessionOutput, type Target, type TargetId } from "./types.js";

/** The median colour each region had on photo `t` when it was set, by label (metrics\delta.ts deltaMetrics). */
export function labBaselines(s: Session, t: Target): Map<string, Lab> {
  return new Map(s.regions.flatMap((r) => (r.lab_baselines[t.id] ? [[r.label, r.lab_baselines[t.id] as Lab] as const] : [])));
}

export async function setRegions(s: Session, args: RegionArgs): Promise<SessionOutput> {
  if (args.regions.length > MAX_REGIONS) throw new ToolError("INVALID_ARGUMENTS", `At most ${MAX_REGIONS} regions.`, false);
  const labels = new Set<string>();
  for (const r of args.regions) {
    const problem = boxProblem(r.box);
    if (problem) throw new ToolError("INVALID_ARGUMENTS", `Region "${r.label}": ${problem}.`, false);
    if (labels.has(r.label)) throw new ToolError("INVALID_ARGUMENTS", `Two regions are labelled "${r.label}"; labels must differ.`, false);
    labels.add(r.label);
  }
  const photos = (s.mode === "variants" ? s.variants : [s.master]).filter((t): t is Target & { last: Rendered } => t.last !== null);
  if (photos.length === 0) throw new ToolError("NO_PREVIEW_YET", "The session has no preview to measure the regions on yet.", true);
  const regions = args.regions.map((r) => ({ label: r.label, box: r.box }));
  const measured = new Map<TargetId, Metrics>();
  for (const t of photos) {
    // On the export the render was measured on (measure_long_edge, issue #168), so the step after compares like with like.
    const metrics = await measureAgain(t.last.preview, regions);
    t.last = { ...t.last, metrics };
    measured.set(t.id, metrics);
  }
  s.regions = args.regions.map((r): RegionState => {
    const preserve = r.preserve === true;
    const baselines: Partial<Record<TargetId, RegionBaseline>> = {};
    const lab_baselines: Partial<Record<TargetId, Lab>> = {};
    for (const [id, metrics] of measured) {
      const m = metrics.regions.find((x) => x.label === r.label);
      if (!m) continue;
      lab_baselines[id] = m.lab;
      if (preserve) baselines[id] = { hue_mean: m.hue_mean, saturation_mean: m.saturation_mean };
    }
    return { kind: r.kind, label: r.label, box: r.box, preserve, baselines, lab_baselines };
  });
  saveLog(s);
  // The regions as measured on the photo the last call worked on (else the first measured).
  const shown = measured.has(s.active.id) ? s.active.id : (photos[0] as Target).id;
  const variants = s.mode === "variants";
  return {
    json: {
      ok: true,
      session_id: s.id,
      ...(variants ? { measured_on: shown, photos: [...measured.keys()] } : {}),
      regions: (measured.get(shown) as Metrics).regions,
      preserved: s.regions
        .filter((r) => r.preserve)
        .map((r) => ({ label: r.label, baseline: r.baselines[shown] ?? null, ...(variants ? { baselines: r.baselines } : {}) })),
      note:
        `Region metrics appear in every later metrics.regions[], and each pass's delta_metrics.regions[].delta_e_00 gives the color drift from now (lr_help section 4). A preserved region's mean hue may drift at most ${REGION_PRESERVE.hueDegrees} degrees ` +
        `and its mean saturation ${REGION_PRESERVE.saturationPoints} points from the values measured now` +
        `${variants ? " on each copy" : ""}; a step that drifts further is undone.`,
    },
    log: { session_id: s.id, regions: s.regions.map((r) => ({ label: r.label, preserve: r.preserve })) },
  };
}
