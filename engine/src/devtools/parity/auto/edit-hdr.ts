import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "HDR on and off, and its SDR version tuned to the edit", issues: [360], command: "edit:check", args: ["hdr", "--fixtures", "{fixtures}"] };
