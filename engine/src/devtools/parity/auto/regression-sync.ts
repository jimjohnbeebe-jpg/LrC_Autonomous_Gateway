import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "existing check: masks synced to other photos", issues: [274], command: "syncmasks:check", args: ["--fixtures", "{fixtures}"] };
