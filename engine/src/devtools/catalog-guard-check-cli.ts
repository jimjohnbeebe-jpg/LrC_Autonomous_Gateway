// `npm run catalog-guard:check` from the command line (steps: catalog-guard-check.ts, set-up and result: check-kit.ts). Run
// from the repo root with Lightroom open on a catalog that `npm run catalog:throwaway` marked and that holds a photo.

import { guardSteps } from "./catalog-guard-check.js";
import { runCheckCli } from "./check-kit.js";

runCheckCli("catalog-guard-check", guardSteps);
