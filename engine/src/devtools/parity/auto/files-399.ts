import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "a virtual copy exported as an original carries its own edits", issues: [399], command: "files:check", args: ["--fixtures", "{fixtures}", "--only", "399"] };
