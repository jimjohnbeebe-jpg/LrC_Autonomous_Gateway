import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "the export record names the photo of every file", issues: [346], command: "files:check", args: ["--fixtures", "{fixtures}", "--only", "346"] };
