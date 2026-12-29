import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "an original exported over an older raw does not take its .acr", issues: [423], command: "files:check", args: ["--fixtures", "{fixtures}", "--only", "423"] };
