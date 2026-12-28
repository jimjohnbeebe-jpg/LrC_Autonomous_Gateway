// Issue #400: the change map of a mask against what was drawn (changemap-check-cli.ts).

import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "change map: where an edit changed the photo", issues: [400], command: "changemap:check", args: ["--fixtures", "{fixtures}"] };
