// The lr_get_write_status steps of `npm run audit:check` (GitHub issue #309 group 4): a real batch cut off by a lost
// connection while Lightroom works on a photo, what the tool says of it, and the batch gone on with as the tool's text tells.
// The CLI (audit-check-cli.ts) gives the photos and the cut. Report: docs\reports\phase11\WRITE-STATUS-309.md.

import { call, step, type Json, type StepLog } from "./library-check.js";
import type { Photos } from "./audit-check.js";

export type CutCheck = StepLog & {
  photos: Photos;
  /** Drops the connection `ms` after the nth command of this name is sent, once, and connects again. */
  cut: (name: string, nth: number, ms: number) => void;
  /** How long Lightroom gets to finish what it was at. */
  settleMs?: number;
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const uuids = (v: unknown): string[] => (Array.isArray(v) ? (v as Json[]).map((x) => String(x["uuid"])) : []);
export const newest = async (c: StepLog): Promise<Json> => {
  const list = await call(c.tools, "lr_get_write_status", { limit: 1 });
  return call(c.tools, "lr_get_write_status", { operation_id: String((list["operations"] as Json[] | undefined)?.[0]?.["operation_id"] ?? "none") });
};

export async function runStatusSteps(c: CutCheck): Promise<void> {
  const { one, sameA, sameB } = c.photos;
  await step(c, "lr_get_write_status tells a finished batch", async () => {
    const j = await call(c.tools, "lr_set_rating", { uuids: [sameA, sameB], rating: 2 });
    const s = await newest(c);
    return { checks: { "tool and state": s["tool"] === "lr_set_rating" && s["state"] === "finished", "both done": same(s["done"], [sameA, sameB]) }, detail: { j, s } };
  });
  await step(c, "lr_get_write_status after the connection was lost in the middle of a batch", async () => {
    const removed = await call(c.tools, "lr_smart_previews", { uuids: [one], action: "remove", confirm: true });
    c.cut("smart_preview", 2, 50);
    const batch = await call(c.tools, "lr_smart_previews", { uuids: [sameA, one, sameB], action: "build" });
    await new Promise((resolve) => setTimeout(resolve, c.settleMs ?? 15_000));
    const s = await newest(c);
    const check = (s["check"] as Json[] | undefined)?.[0];
    const now = await call(c.tools, "lr_smart_previews", { uuids: [sameA, one, sameB], action: "status" });
    const states = ((now["photos"] as Json[] | undefined) ?? []).map((p) => p["smart_preview"]);
    const rest = await call(c.tools, "lr_smart_previews", { uuids: Array.isArray(s["not_started"]) ? s["not_started"] : [], action: "build" });
    return {
      checks: {
        "the batch stopped": batch["code"] === "BRIDGE_DISCONNECTED",
        "first done, second to check, third not started": s["state"] === "stopped" && same(s["done"], [sameA]) && same(uuids(s["check"]), [one]) && same(s["not_started"], [sameB]),
        "Lightroom told that it finished the second": String(check?.["why"]).startsWith("Lightroom did smart_preview"),
        "and that is so": same(states, ["present", "present", "absent"]),
        "gone on with the third": same(uuids(rest["photos"]), [sameB]),
      },
      detail: { removed, batch, s, now, rest },
    };
  });
}
