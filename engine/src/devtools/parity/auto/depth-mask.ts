import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "a depth range on a photo without a depth map is refused and leaves nothing", issues: [361], command: "depthmask:check", args: ["--fixtures", "{fixtures}"] };
