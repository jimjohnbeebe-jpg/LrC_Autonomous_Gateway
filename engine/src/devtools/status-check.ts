// `npm run status:check` (GitHub issue #402): what a call that answers `pending` and lr_get_write_status tell while Lightroom
// works on a contact sheet, over MCP as an app sees it, with the call deadline cut to DEADLINE_MS. It only reads, so it runs
// in any catalog; the set-up is status-check-cli.ts. Report: docs\reports\phase11\STATUS-402.md.

import { step, type Json, type StepLog } from "./library-check.js";

/** Short enough that a sheet of exact exports is still being made [inference: about 1-3 s a photo, defs-context.ts]. */
export const DEADLINE_MS = 500;
export const SHEET_PHOTOS = 8;
/** The status must answer within this with Lightroom closed (issue #402), so also while it works. */
const ANSWER_MS = 3000;
/** One photo is enough to be cut off; fewer than this and the check has nothing to show. */
const TRIES = 600;

export type StatusCheck = StepLog & { callMcp: (name: string, args: Json) => Promise<Json>; pauseMs?: number };

const list = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks the status, timed. */
async function status(c: StatusCheck): Promise<{ now: Json; ms: number }> {
  const started = performance.now();
  const j = await c.callMcp("lr_get_write_status", {});
  return { now: (j["now"] ?? {}) as Json, ms: Math.round(performance.now() - started) };
}

export async function statusSteps(c: StatusCheck): Promise<void> {
  let uuids: string[] = [];
  await step(c, "the status with nothing running", async () => {
    let found = await c.callMcp("lr_search_photos", { limit: SHEET_PHOTOS });
    for (let i = 0; found["pending"] === true && i < TRIES; i++) found = await c.callMcp("lr_search_photos", { limit: SHEET_PHOTOS });
    uuids = list(found, "photos").map((p) => String(p["uuid"]));
    const s = await status(c);
    return { checks: { "the catalog has photos": uuids.length > 0, connected: s.now["lightroom"] === "connected", "nothing runs": list(s.now, "running").length === 0 && list(s.now, "calls").length === 0, "in time": s.ms < ANSWER_MS }, detail: { photos: uuids.length, ...s } };
  });
  const sheet = { uuids, quality: "exact" };
  await step(c, "a contact sheet that takes longer says what Lightroom does", async () => {
    const j = await c.callMcp("lr_get_contact_sheet", sheet);
    const running = list(j, "running")[0];
    return { checks: { pending: j["pending"] === true, "Lightroom's state": j["lightroom"] === "connected", "names the command": running?.["command"] === "export_preview", "seconds counted": typeof j["seconds"] === "number" && typeof running?.["seconds"] === "number" }, detail: j };
  });
  await step(c, "asking the status meanwhile, then the same sheet again", async () => {
    await wait(c.pauseMs ?? 1500);
    const s = await status(c);
    const mine = list(s.now, "calls").find((x) => x["tool"] === "lr_get_contact_sheet");
    let j = await c.callMcp("lr_get_contact_sheet", sheet);
    const again: number[] = [];
    for (let i = 0; j["pending"] === true && i < TRIES; i++) {
      again.push(Number(j["seconds"]));
      j = await c.callMcp("lr_get_contact_sheet", sheet);
    }
    const text = JSON.stringify(s.now);
    return {
      checks: {
        "the status names the call": mine !== undefined,
        "in time": s.ms < ANSWER_MS,
        "no photo named": uuids.every((u) => !text.includes(u)) && !/[A-Za-z]:\\/.test(text),
        "the sheet was not started again": again.every((n, i) => i === 0 || n >= (again[i - 1] as number)),
        "the sheet came": list(j, "cells").length + list(j, "failed").length === uuids.length,
      },
      detail: { ...s, again: again.length, seconds: again.at(-1), cells: list(j, "cells").length, failed: list(j, "failed").length },
    };
  });
}
