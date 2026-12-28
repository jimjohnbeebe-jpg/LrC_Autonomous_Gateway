// lr_set_regions: region boxes measured on every render; `preserve` guards their hue and
// saturation (guardrail.ts regionDrift). No Lightroom call: the regions are measured on the last
// preview of each photo the session edits (the master, or in Variants mode each copy), and a
// preserved region keeps a baseline per photo, since the copies look different, as every region does for its
// median colour (labBaselines: the CIEDE2000 drift each pass reports, issue #396; measured on one even patch per photo,
// patches.ts, issue #420; a limit on it, `max_delta_e`, guardrail.ts regionDrift, issue #421) [handle:
// tests\session-variants-faults.test.ts "measures regions on every copy and keeps a baseline per copy";
// tests\session-region-drift.test.ts].

import { ToolError } from "../mcp/errors.js";
import { EVEN_SPREAD, PATCH_MIN_PX, boxProblem, type Lab, type Metrics, type Patch } from "../metrics/index.js";
import { choosePatches, measureAgain } from "../preview/index.js";
import { saveLog } from "./io.js";
import { geometryOf } from "./patches.js";
import { REGION_PRESERVE } from "./rules.js";
import { MAX_REGIONS, type RegionArgs, type RegionBaseline, type RegionState, type Rendered, type Session, type SessionOutput, type Target, type TargetId } from "./types.js";

/** The median colour each region had on photo `t` when it was set, by label (metrics\delta.ts deltaMetrics). */
export function labBaselines(s: Session, t: Target): Map<string, Lab> {
  return new Map(s.regions.flatMap((r) => (r.lab_baselines[t.id] ? [[r.label, r.lab_baselines[t.id] as Lab] as const] : [])));
}

/** What lr_set_regions says of a region's patch on the photo shown. */
function patchRow(r: RegionState, patch: Patch | null, m: Metrics["regions"][number]): Record<string, unknown> {
  const limit = r.max_delta_e === undefined ? {} : { max_delta_e: r.max_delta_e };
  if (!patch) {
    const note = `too small for an even patch: the box is ${m.rect.width} x ${m.rect.height} px where it is measured, and a patch needs ${PATCH_MIN_PX} px a side. Its color is the median of the whole box, edges included; a larger box, or measure_long_edge at lr_begin_session, gives a patch.`;
    return { label: r.label, patch: null, ...limit, note };
  }
  const uneven = patch.spread > EVEN_SPREAD ? { note: "no even patch in this box: even the best one varies this much, so read its color with care, or move the box to a plainer part." } : {};
  return { label: r.label, patch: patch.box, spread: patch.spread, clipped_pct: patch.clipped_pct, ...limit, ...uneven };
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
  const boxes = args.regions.map((r) => r.box);
  const patches = new Map<TargetId, Array<Patch | null>>();
  const measured = new Map<TargetId, Metrics>();
  for (const t of photos) {
    // On the export the render was measured on (measure_long_edge, issue #168), so the step after compares like with like.
    const chosen = await choosePatches(t.last.preview, boxes);
    patches.set(t.id, chosen);
    const metrics = await measureAgain(t.last.preview, args.regions.map((r, i) => ({ label: r.label, box: r.box, patch: chosen[i]?.box })));
    t.last = { ...t.last, metrics };
    t.patchGeometry = geometryOf(t.last.settings);
    measured.set(t.id, metrics);
  }
  s.regions = args.regions.map((r, i): RegionState => {
    const preserve = r.preserve === true;
    const baselines: Partial<Record<TargetId, RegionBaseline>> = {};
    const lab_baselines: Partial<Record<TargetId, Lab>> = {};
    for (const [id, metrics] of measured) {
      const m = metrics.regions.find((x) => x.label === r.label);
      if (!m) continue;
      lab_baselines[id] = m.lab;
      if (preserve) baselines[id] = { hue_mean: m.hue_mean, saturation_mean: m.saturation_mean };
    }
    const places = Object.fromEntries([...patches].map(([id, chosen]) => [id, chosen[i]?.box ?? null])) as RegionState["patches"];
    return { kind: r.kind, label: r.label, box: r.box, preserve, baselines, lab_baselines, patches: places, ...(r.max_delta_e === undefined ? {} : { max_delta_e: r.max_delta_e }) };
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
      colors: s.regions.map((r, i) => patchRow(r, patches.get(shown)?.[i] ?? null, (measured.get(shown) as Metrics).regions[i] as Metrics["regions"][number])),
      preserved: s.regions
        .filter((r) => r.preserve)
        .map((r) => ({ label: r.label, baseline: r.baselines[shown] ?? null, ...(variants ? { baselines: r.baselines } : {}) })),
      note:
        `Region metrics appear in every later metrics.regions[], and each pass's delta_metrics.regions[].delta_e_00 gives the color drift from now (lr_help section 4). A preserved region's mean hue may drift at most ${REGION_PRESERVE.hueDegrees} degrees ` +
        `and its mean saturation ${REGION_PRESERVE.saturationPoints} points from the values measured now` +
        `${variants ? " on each copy" : ""}; a step that drifts further is undone.` +
        (s.regions.some((r) => r.max_delta_e !== undefined) ? " A pass that moves a region's color (delta_e_00.baseline.color) past its max_delta_e is undone too." : ""),
    },
    log: { session_id: s.id, regions: s.regions.map((r) => ({ label: r.label, preserve: r.preserve, ...(r.max_delta_e === undefined ? {} : { max_delta_e: r.max_delta_e }) })) },
  };
}
