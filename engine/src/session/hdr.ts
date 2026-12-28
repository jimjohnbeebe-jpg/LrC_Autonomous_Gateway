// A session photo in Lightroom's HDR mode (GitHub issue #360): what the previews and metrics then show, and what happens when the
// user turns HDR on or off while the session is open. The exported JPEG changes by itself then (15 of 255 on average on a raw
// [handle: docs\reports\phase11\PARITY-PROBES.md "P3, HDR"]), so the photo is rendered again before the next step and the
// regions count their drift from there: a switch is not a color change a pass made.

import type { Lab, Metrics } from "../metrics/index.js";

// The parts of types.ts this needs: importing it would close an import cycle through io.ts, as in patches.ts.
type TargetId = "master" | "A" | "B" | "C"; // types.ts TargetId
type Guarded = { label: string; preserve: boolean; baselines: Partial<Record<TargetId, { hue_mean: number | null; saturation_mean: number }>>; lab_baselines: Partial<Record<TargetId, Lab>> };

export const HDR_NOTE =
  "HDR is on for this photo: the preview and its metrics are its SDR version, what an sRGB JPEG shows. They cannot show or measure the brighter range of an HDR screen; clip_high_pct counts the SDR version's white.";

export const hdrNote = (hdr: boolean): { hdr?: string } => (hdr ? { hdr: HDR_NOTE } : {});

/** The regions of photo `id` count from `now`, the first render after HDR was switched. */
export function regionsFromHere(regions: readonly Guarded[], id: TargetId, now: Metrics): void {
  for (const r of regions) {
    const m = now.regions.find((x) => x.label === r.label);
    if (!m) continue;
    if (r.lab_baselines[id]) r.lab_baselines[id] = m.lab;
    if (r.preserve && r.baselines[id]) r.baselines[id] = { hue_mean: m.hue_mean, saturation_mean: m.saturation_mean };
  }
}

export const hdrSwitched = (on: boolean): string =>
  `HDR was turned ${on ? "on" : "off"} in Lightroom since the last render, which changes the preview by itself. The photo was rendered again before this step; its deltas, and the drift of its regions, count from there. Compare with passes from before only by eye.`;
