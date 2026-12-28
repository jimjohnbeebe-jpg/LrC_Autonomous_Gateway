import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "existing check: color grading in one of two masks", issues: [349], command: "maskgrade:check", args: ["--fixtures", "{fixtures}"] };
