import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "only the chosen photos imported", issues: [405], command: "files:check", args: ["--fixtures", "{fixtures}", "--only", "405"] };
