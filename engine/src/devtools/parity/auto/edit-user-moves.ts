import type { ParityCheck } from "../check.js";

export const check: ParityCheck = { title: "the user's slider moves are held, and redo", issues: [379, 378], command: "edit:check", args: ["user-moves", "--fixtures", "{fixtures}"] };
