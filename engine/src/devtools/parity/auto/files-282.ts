import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "JPEG XL and AVIF exports open with the right size", issues: [282], command: "files:check", args: ["--fixtures", "{fixtures}", "--only", "282"] };
