// `npm run locks:check [-- --undo | --after]` from the command line (steps: locks-check.ts, set-up and result: check-kit.ts).
// Run from the repo root with Lightroom open on a catalog that `npm run catalog:throwaway` marked and that holds a photo.

import { runCheckCli } from "./check-kit.js";
import { afterSteps, lockSteps, onLastCopy, undoSteps } from "./locks-check.js";

runCheckCli("locks-check", process.argv.includes("--undo") ? onLastCopy(undoSteps) : process.argv.includes("--after") ? onLastCopy(afterSteps) : lockSteps);
