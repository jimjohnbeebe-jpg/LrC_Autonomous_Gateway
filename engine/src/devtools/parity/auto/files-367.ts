import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "a client's list of favorites becomes a collection", issues: [367], command: "files:check", args: ["--fixtures", "{fixtures}", "--only", "367"] };
