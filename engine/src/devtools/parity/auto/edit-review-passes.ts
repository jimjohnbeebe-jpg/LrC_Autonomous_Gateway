import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "look back through an edit, and mix two passes", issues: [407], command: "edit:check", args: ["review-passes", "--fixtures", "{fixtures}"] };
