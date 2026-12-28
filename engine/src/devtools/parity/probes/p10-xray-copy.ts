// P10 (issue #400): on a virtual copy, does pushing one mask hard show that mask's shape, for every kind the test photo can
// have? The same push on the photo itself is the measure: both shapes must be the same, and nothing else may change.

import { AI_KINDS, type MaskKind } from "../../../params/index.js";
import type { Geometry } from "../../../params/mask-ops.js";
import { imageDiff } from "../../mask-copy-probe.js";
import type { ParityCheck } from "../check.js";
import { addMasks, describe, overlap, RAW, xray } from "../lab.js";

const HAND: ReadonlyArray<{ kind: MaskKind; geometry: Geometry }> = [
  { kind: "linear", geometry: { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.9 } } },
  { kind: "radial", geometry: { left: 0.3, top: 0.3, right: 0.7, bottom: 0.7, feather: 60 } },
  { kind: "luminance", geometry: { lum_range: [0.5, 0.6, 1, 1] } },
  { kind: "color_range", geometry: { sample: { l: 0.6, a: 0.6, b: 0.6 }, color_amount: 0.5 } },
  { kind: "brush", geometry: { strokes: [{ points: [{ x: 0.2, y: 0.8 }, { x: 0.8, y: 0.8 }], radius: 0.05 }] } },
];
const AI: MaskKind[] = ["subject", "sky", "background", "landscape_mountains", "landscape_natural_ground", "landscape_vegetation", "landscape_sky"];

export const check: ParityCheck = {
  title: "one mask's shape from a pushed virtual copy, for each kind",
  issues: [400],
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    const uuid = photo!.uuid;
    const masks = await addMasks(kit, uuid, [...HAND, ...AI.map((kind) => ({ kind }))]);
    kit.finding("kinds not on this photo or not computed", masks.filter((m) => !m.computed).map((m) => m.kind));
    kit.finding("kinds not tried", ["depth_range (P1)", ...Object.keys(AI_KINDS).filter((k) => !AI.includes(k as MaskKind))]);
    const rest = await kit.lab.render(uuid, "photo-rest");
    const copy = await kit.lab.copy(uuid, "AVG x-ray");
    const copyRest = await kit.lab.render(copy, "copy-rest");
    const noise = await imageDiff(rest, copyRest);
    kit.finding("photo and untouched copy, difference 0-255", noise);
    const ids = (await kit.lab.table(copy)).length;
    kit.finding("masks on the photo and on the copy", [masks.length, ids]);
    for (const m of masks.filter((x) => x.computed)) {
      await kit.step(m.kind, async () => {
        const t0 = performance.now();
        const onCopy = await xray(kit, copy, m.id, copyRest, `copy-${m.kind}`);
        const ms = Math.round(performance.now() - t0);
        const onPhoto = await xray(kit, uuid, m.id, rest, `photo-${m.kind}`);
        const same = overlap(onCopy.shape, onPhoto.shape);
        const seen = { ...describe(onCopy.shape), overlap_with_the_photo: same, difference: await imageDiff(onCopy.jpeg, onPhoto.jpeg), ms };
        kit.finding(m.kind, seen);
        return { checks: { "the mask shows": seen.share > 0, "same shape as on the photo": same >= 0.99 }, detail: null };
      });
    }
  },
};
