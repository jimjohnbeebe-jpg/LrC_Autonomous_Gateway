import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "marks taken back, and photos the user marked left alone", issues: [404, 418, 419], command: "audit:check", args: ["--marks", "--build", "{build}"] };
