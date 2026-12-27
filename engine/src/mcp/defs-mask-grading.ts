// The `grading` argument of lr_create_mask and lr_edit_mask (GitHub issue #349; params\mask-grading.ts, which has the
// handles), moved out of defs-masks.ts for module size (rule 01).

import { z } from "zod";
import { GRADE_FIELDS } from "../params/index.js";

const value = (...path: string[]) => {
  const f = GRADE_FIELDS.find((g) => g.path.join(".") === path.join(".")) as (typeof GRADE_FIELDS)[number];
  return z.number().int().min(f.min).max(f.max).optional();
};
const wheel = (w: string) => z.strictObject({ hue: value(w, "hue"), sat: value(w, "sat"), lum: value(w, "lum") }).optional();

export const grading = z
  .strictObject({ shadows: wheel("shadows"), midtones: wheel("midtones"), highlights: wheel("highlights"), global: wheel("global"), blending: value("blending"), balance: value("balance") })
  .describe(
    "color grading inside the mask only (the Masking panel's wheels), e.g. { shadows: { hue: 220, sat: 20 } }. Each value given is SET, in the units of the global grading.* settings; the others keep theirs. On lr_create_mask it is written after the mask, and a failure takes the new mask out again. " +
      "Needs Lightroom Classic 16 or later (FEATURE_UNAVAILABLE before). Not yet tried in Lightroom, and the ranges inside a mask are assumed to be the global ones: look at the result. " +
      "Goes through Lightroom's Develop module: the session's photo must be selected and open in Develop (NOT_IN_DEVELOP otherwise: ask the user to press D in Lightroom)",
  );
