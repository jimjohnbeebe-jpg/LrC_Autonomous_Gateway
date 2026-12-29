import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "a region's even patch, and its limit on color change", issues: [420, 421], command: "edit:check", args: ["region-color", "--fixtures", "{fixtures}"] };
