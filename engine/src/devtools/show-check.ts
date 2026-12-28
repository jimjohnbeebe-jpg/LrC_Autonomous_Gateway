// The steps of `npm run show:check` (GitHub issues #358, #374): lr_show_photos' sources, hidden photos, views, zooms and
// panels, and the Quick Collection of lr_add_to_collection, on three photos the check draws and imports and a collection of
// its own. The names Lightroom takes for a view and a panel are answers: the check fails when a tool says something else than
// what Lightroom then shows, as far as the SDK tells. Whether the screen looks right is asked in the test session.
// Report: docs\reports\phase11\SHOW-358-374.md.

import path from "node:path";
import { SHOW_VIEWS, SHOW_ZOOMS } from "../mcp/tools-show.js";
import { filterWords } from "../mcp/view-filter.js";
import { call, step, type Json } from "./library-check.js";
import { refusedAs, type PhotoCheck, type PhotoCheckPlan } from "./drawn-photo-check.js";
import { undoShow } from "./show-undo.js";

const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const show = (c: PhotoCheck, args: Json): Promise<Json> => call(c.tools, "lr_show_photos", args);
const hidden = (j: Json): unknown[] => (rows(j, "hidden").length > 0 ? rows(j, "hidden") : rows((j["details"] as Json | undefined) ?? {}, "hidden")).map((h) => h["uuid"]);
const after = (j: Json): Json => (j["after"] as Json | undefined) ?? {};
const open = (j: Json): Json => rows(after(j), "sources")[0] ?? {};

/** The selected photos, the active one first, as another tool reads them; [] for none. */
const selected = async (c: PhotoCheck): Promise<unknown[]> => rows(await call(c.tools, "lr_get_selected_photos", {}), "photos").map((p) => p["uuid"]);
const undo = (c: PhotoCheck, j: Json): Promise<Json> => undoShow(c.tools, j["undo"]);
/** The Library filter as Lightroom has it now, in words; none when it hides nothing. */
const filterNow = async (c: PhotoCheck): Promise<string[]> => filterWords((await c.client.request("get_active_sources", {})).filter ?? {});

/** The `undo` of the first call, which goes back to what the user had open and their filter; for the cleanup. */
const start = new WeakMap<object, unknown>();

async function sources(c: PhotoCheck): Promise<void> {
  const [one, two, three] = c.photos as [string, string, string];
  const made = await call(c.tools, "lr_create_collection", { name: c.prefix });
  const id = made["id"];
  await call(c.tools, "lr_add_to_collection", { collection_id: id, uuids: [one, two] });
  let first: Json = {};
  await step(c, "a collection opened and two photos selected, the first one active", async () => {
    first = await show(c, { collection: c.prefix, uuids: [two, one], view: "grid" });
    start.set(c.tools, first["undo"]);
    const now = await selected(c);
    return { checks: { "both shown, none hidden": first["shown"] === 2 && hidden(first).length === 0, "the collection is open": open(first)["id"] === id, "selected as asked": same(now, [two, one]), "no warnings": first["warnings"] === undefined }, detail: { first, now } };
  });
  await step(c, "a photo outside the collection is named, and the view put back when nothing can be shown", async () => {
    const some = await show(c, { collection_id: id, uuids: [three, one] });
    const now = await selected(c);
    const none = await show(c, { collection_id: id, uuids: [three] });
    const still = await selected(c);
    return { checks: { "named as hidden": same(hidden(some), [three]), "the other one selected": same(now, [one]), "none: refused": none["code"] === "NOT_SHOWING", "the selection is back": same(still, now) }, detail: { some, now, none, still } };
  });
  await step(c, "without a source, a photo outside what is open is found, and undo goes back", async () => {
    const j = await show(c, { uuids: [three] });
    const now = await selected(c);
    const back = await undo(c, j);
    const then = await selected(c);
    return { checks: { shown: j["shown"] === 1 && same(now, [three]), "All Photographs opened": open(j)["kind"] === "all_photographs", "back in the collection": open(back)["id"] === id && same(then, [one]) }, detail: { j, now, back, then } };
  });
  await step(c, "a photo a Library filter hides is named with the filter; a switch of source and its undo leave the filter on", async () => {
    // A filter belongs to its source: the check's collection is open for all of this.
    await show(c, { collection_id: id, select_none: true, view: "grid" });
    const { filter: earlier } = await c.client.request("get_active_sources", {});
    if (earlier === undefined) throw new Error("the Library filter could not be read, so it was not changed");
    // Its answer may be lost though Lightroom took the filter, so the earlier one goes back whatever this says. If that fails
    // too, the filter goes with the collection, which the cleanup deletes.
    const set = await call(c.tools, "lr_set_library_filter", { stars: 5 });
    const stars = await filterNow(c);
    const none = await show(c, { collection_id: id, uuids: [one] });
    const said = ((none["details"] as Json | undefined)?.["library_filter"] as Json | undefined) ?? {};
    // The third photo is not in the Quick Collection, so the collection is opened again after the switch.
    const nothing = await show(c, { source: "quick_collection", uuids: [three] });
    const kept = await filterNow(c);
    const elsewhere = await show(c, { uuids: [three] });
    const gone = await filterNow(c);
    const undone = await undo(c, elsewhere);
    const again = await filterNow(c);
    c.say(`  ANSWER: after a switch of source the filter lets through only: ${gone.join("; ") || "everything (it is off)"}`);
    const back = await call(c.tools, "lr_set_library_filter", { restore: earlier });
    const then = await show(c, { collection_id: id, uuids: [one] });
    return {
      checks: { "the filter was set and put back": set["code"] === undefined && back["code"] === undefined, "refused, with the filter": none["code"] === "NOT_SHOWING" && same(said["shows_only"], ["5 stars or more"]), "on again after a switch that found nothing": nothing["code"] === "NOT_SHOWING" && same(kept, stars), "found elsewhere, and the filter named": elsewhere["shown"] === 1 && (same(gone, stars) || String(elsewhere["warnings"]).includes("5 stars or more")), "on again after undo": undone["code"] === undefined && open(undone)["id"] === id && same(again, stars), "shown again without it": then["shown"] === 1 },
      detail: { set, stars, none, nothing, kept, elsewhere, gone, undone, again, back, then },
    };
  });
  await step(c, "nothing selected, a photo shown, and undo leaves nothing selected again", async () => {
    await show(c, { collection_id: id, select_none: true });
    const none = await selected(c);
    const back = await undo(c, await show(c, { uuids: [one] }));
    const then = await selected(c);
    return { checks: { "nothing selected": none.length === 0, "nothing again": back["code"] === undefined && then.length === 0 }, detail: { none, back, then } };
  });
  await step(c, "a folder opened", async () => {
    const file = String(rows(await call(c.tools, "lr_search_photos", { filename: c.prefix, limit: 1 }), "photos")[0]?.["path"]);
    const j = await show(c, { folder: path.win32.dirname(file), uuids: [one, two, three] });
    return { checks: { "the folder is open": open(j)["kind"] === "folder", "all three shown": j["shown"] === 3 }, detail: { file, j } };
  });
}

async function quick(c: PhotoCheck): Promise<void> {
  const [one, two, three] = c.photos as [string, string, string];
  await step(c, "photos into the Quick Collection and out again, the selection and what is open unchanged", async () => {
    const start = await show(c, { collection: c.prefix, uuids: [two] });
    const added = await call(c.tools, "lr_add_to_collection", { quick_collection: true, uuids: [one, three, "no such photo"] });
    const info = await call(c.tools, "lr_get_catalog_info", {});
    const still = await selected(c);
    const seen = await show(c, { source: "quick_collection", uuids: [one, two, three] });
    const removed = await call(c.tools, "lr_add_to_collection", { quick_collection: true, uuids: [one], remove: true });
    const then = await show(c, { source: "quick_collection", uuids: [one, three] });
    return {
      checks: {
        "sent two, one not found": same(added["sent"], [one, three]) && same(added["not_found"], ["no such photo"]),
        "selection and source unchanged": same(still, [two]) && rows(info, "active_sources")[0]?.["id"] === open(start)["id"],
        "the two are in it, the third is not": same(hidden(seen), [two]),
        "one taken out": same(hidden(then), [one]),
      },
      detail: { start, added, still, seen, removed, then },
    };
  });
}

async function views(c: PhotoCheck): Promise<void> {
  const [one, two] = c.photos as [string, string];
  const said = (j: Json): string => (j["code"] !== undefined ? String(j["message"]) : Array.isArray(j["warnings"]) ? (j["warnings"] as string[]).join(" ") : "taken");
  await step(c, "each view, zoom and panel, and the module Lightroom then is in", async () => {
    const seen: Json[] = [];
    const wrong: unknown[] = [];
    const go = async (what: string, args: Json, module?: string) => {
      const j = await show(c, args);
      c.say(`  ANSWER: ${what}: ${said(j)}`);
      seen.push({ what, said: said(j), module: after(j)["module"] });
      if (said(j) !== "taken" || (module !== undefined && after(j)["module"] !== module)) wrong.push(what);
    };
    for (const view of SHOW_VIEWS) await go(`view ${view}`, { view, uuids: [one, two] }, view === "develop" || view === "before_after" ? "develop" : "library");
    await show(c, { view: "loupe", uuids: [one] });
    for (const zoom of SHOW_ZOOMS) await go(`zoom ${zoom}`, { zoom });
    for (const panel of ["exposure", "hsl.orange.sat", "sharpening.amount"]) await go(`panel of ${panel}`, { panel, uuids: [one] }, "develop");
    return { checks: { "all taken": wrong.length === 0 }, detail: { wrong, seen } };
  });
}

export const SHOW_CHECK: PhotoCheckPlan = {
  id: "show",
  title: "Show photos check",
  count: 3,
  needs: (client) => refusedAs(client, "show_photos", {}, /nothing to show/),
  steps: async (c) => {
    await sources(c);
    await quick(c);
    await views(c);
  },
  cleanup: async (c) => {
    const back = start.has(c.tools) ? await undoShow(c.tools, start.get(c.tools)) : {};
    start.delete(c.tools);
    await call(c.tools, "lr_add_to_collection", { quick_collection: true, uuids: c.photos, remove: true });
    const j = await call(c.tools, "lr_delete_collection", { collection: c.prefix, confirm: true });
    const left = [
      ...(j["deleted"] === true ? [] : [`the collection ${c.prefix}`]),
      ...(back["code"] === undefined ? [] : [`what was open before, with its Library filter (${String(back["message"] ?? back["code"])})`]),
    ];
    return left.length === 0 ? null : left.join("; ");
  },
};
