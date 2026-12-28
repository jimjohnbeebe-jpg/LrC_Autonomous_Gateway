import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "existing check: exports with saved presets", issues: [351], command: "export-preset:check", args: ["--fixtures", "{fixtures}"] };
