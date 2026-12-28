// The steps of `npm run audit:check -- --marks` for lr_undo_marks (GitHub issue #418) and protection_mode
// skip_marked_photos (issue #419), after those of marks-steps.ts and on the same three photos. "The user" is a bare
// bridge command, which the write journal does not record. Report: docs\reports\phase11\UNDO-MARKS-418.md.

import { call, step, type Json } from "./library-check.js";
import type { MarksCheck } from "./marks-steps.js";

export type UndoCheck = MarksCheck & {
  /** Sets a rating as the user would: not through a tool. */
  asUser: (uuid: string, rating: number) => Promise<void>;
  /** The code of undo_marks sent for another catalog, or "written". */
  elsewhere: (uuid: string) => Promise<string>;
};

const CUSTOM = "AVG custom label";
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function runUndoSteps(c: UndoCheck): Promise<void> {
  const { marked, fresh, custom } = c.photos;
  const skip = { protection_mode: "skip_marked_photos" };
  const marksOf = async (uuid: string): Promise<unknown[]> => {
    const p = rows(await call(c.tools, "lr_get_metadata", { uuids: [uuid] }), "photos")[0] ?? {};
    return [p["rating"], p["flag"], p["label"]];
  };
  const clear = async (uuid: string): Promise<void> => {
    await call(c.tools, "lr_set_rating", { uuids: [uuid], rating: 0 });
    await call(c.tools, "lr_set_flag", { uuids: [uuid], flag: "none" });
    await call(c.tools, "lr_set_color_label", { uuids: [uuid], label: "none" });
  };
  const uuids = [marked, custom, fresh];
  const ids: string[] = [];

  await step(c, "skip_marked_photos: a cull with all three tools leaves the marked photos alone", async () => {
    await clear(fresh);
    const before = [await marksOf(marked), await marksOf(custom)];
    const answers = [
      await call(c.tools, "lr_set_flag", { uuids, flag: "pick", ...skip }),
      await call(c.tools, "lr_set_rating", { uuids, rating: 4, ...skip }),
      await call(c.tools, "lr_set_color_label", { uuids, label: "green", ...skip }),
    ];
    ids.push(...answers.map((j) => String(j["operation_id"])));
    return {
      checks: {
        "each passes over the two": answers.every((j) => same(rows(j, "passed_over").map((p) => p["uuid"]), [marked, custom])),
        "each writes the third": answers.every((j) => same(rows(j, "photos").map((p) => p["uuid"]), [fresh])),
        "the third holds all three marks": same(await marksOf(fresh), [4, "pick", "green"]),
        "the two are as before": same([await marksOf(marked), await marksOf(custom)], before),
      },
      detail: { before, answers },
    };
  });
  await step(c, "lr_undo_marks refuses in another catalog", async () => {
    const code = await c.elsewhere(fresh);
    return { checks: { refused: code === "wrong_catalog" }, detail: code };
  });
  let undone: Json = {};
  await step(c, "lr_undo_marks undoes the three calls in one, and keeps the rating changed since", async () => {
    await c.asUser(fresh, 5);
    undone = await call(c.tools, "lr_undo_marks", { operation_ids: ids });
    const kept = rows(undone, "kept").map((k) => [k["uuid"], k["field"], k["current"], k["left"]]);
    return { checks: { "Lightroom holds the user's rating and no other mark": same(await marksOf(fresh), [5, "none", "none"]), "the rating is listed as kept": same(kept, [[fresh, "rating", 5, 4]]), "nothing failed": rows(undone, "failed").length === 0 && rows(undone, "unknown").length === 0 }, detail: undone };
  });
  await step(c, "undoing the undo puts the flag and the label on again", async () => {
    const again = await call(c.tools, "lr_undo_marks", { operation_ids: [undone["operation_id"]] });
    return { checks: { "Lightroom holds them": same(await marksOf(fresh), [5, "pick", "green"]) }, detail: again };
  });
  await step(c, "a custom colour label comes back by its text", async () => {
    const over = await call(c.tools, "lr_set_color_label", { uuids: [custom], label: "red" });
    const back = await call(c.tools, "lr_undo_marks", { operation_ids: [over["operation_id"]] });
    const mark = (rows(back, "photos")[0]?.["marks"] as Json[] | undefined)?.[0];
    return { checks: { "it was overwritten": rows(over, "photos").length === 1, "its text is back": same([mark?.["from"], mark?.["to"]], ["red", CUSTOM]), "Lightroom reads a custom label": (await marksOf(custom))[2] === "white" }, detail: { over, back } };
  });
}
