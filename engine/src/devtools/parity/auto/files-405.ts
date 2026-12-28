import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "photos looked at and chosen before import", issues: [405], command: "files:check", args: ["--fixtures", "{fixtures}", "--only", "405"] };
