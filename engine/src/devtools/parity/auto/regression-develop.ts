import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "existing check: develop settings written directly and through Develop", issues: [394], command: "develop-write:probe", args: ["--fixtures", "{fixtures}"] };
