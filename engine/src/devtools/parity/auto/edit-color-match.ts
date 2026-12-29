import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "one color matched on a second photo", issues: [427], command: "edit:check", args: ["color-match", "--fixtures", "{fixtures}"] };
