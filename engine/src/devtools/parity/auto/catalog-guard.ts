// The steps of `npm run catalog-guard:check`, which takes a photo that is there: here the check brings its own, so that an
// empty checks catalog does too (Greptile, PR #474).

import { guardSteps } from "../../catalog-guard-check.js";
import type { Step } from "../../library-check.js";
import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "a change refused in a catalog that is not approved",
  issues: [354],
  run: async (kit) => {
    await kit.photos(["20260907-_OZ80093.jpg"]);
    const steps: Step[] = [];
    try {
      await guardSteps({ client: kit.client, tools: kit.tools, say: kit.say, steps, outDir: kit.out, stamp: "", catalogPath: kit.client.hello()?.catalog_path ?? "" });
    } finally {
      for (const s of steps) await kit.step(s.step, () => Promise.resolve({ checks: { "as expected": s.ok }, detail: s.detail }));
    }
  },
};
