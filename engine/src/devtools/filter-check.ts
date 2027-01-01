// The steps of `npm run filter:check` (GitHub issues #375, #370): lr_set_library_filter by stars, colors, flag and text on three
// photos the check draws and imports, each time asking the filmstrip which of them are on show; then the filter there was
// before is put back. It fails when what is on show is not what the filter says. Report: docs\reports\phase11\FILTER-375-370.md.

import type { FilterLabel } from "../mcp/view-filter.js";
import { call, step, type Json } from "./library-check.js";
import { refusedAs, type PhotoCheck, type PhotoCheckPlan } from "./drawn-photo-check.js";
import { undoShow } from "./show-undo.js";

const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const COLORS: FilterLabel[] = ["red", "yellow", "green", "blue", "purple"];
const PAGE = 200;
let LATER_MS = 1500;
export const setLaterMs = (ms: number): void => void (LATER_MS = ms); // the tests do not wait

const setFilter = (c: PhotoCheck, args: Json): Promise<Json> => call(c.tools, "lr_set_library_filter", args);
const on = (j: Json): unknown => (j["library_filter"] as Json | undefined)?.["on"];
/** An answer's `undo`, as arguments. */
const undoOf = (j: Json): Json | null => {
  const args = /with (\{.*\}), with/.exec(String(j["undo"]))?.[1];
  return args === undefined ? null : (JSON.parse(args) as Json);
};

/** Which of the check's photos are on show, as their places in c.photos; and the last answer. */
async function onShow(c: PhotoCheck): Promise<{ ours: number[]; last: Json }> {
  const seen = new Set<unknown>();
  let last: Json = {};
  for (let offset = 0; ; offset += PAGE) {
    last = await call(c.tools, "lr_get_selected_photos", { scope: "filmstrip", limit: PAGE, offset });
    for (const p of rows(last, "photos")) seen.add(p["uuid"]);
    if (last["has_more"] !== true) break;
  }
  return { ours: c.photos.flatMap((u, i) => (seen.has(u) ? [i] : [])), last: { ...last, photos: rows(last, "photos").length } };
}

/** Sets a filter and compares what is on show with `want`. */
async function shows(c: PhotoCheck, args: Json, want: number[]): Promise<{ ok: boolean; detail: Json }> {
  const start = performance.now();
  const j = await setFilter(c, args);
  const set_ms = Math.round(performance.now() - start);
  const { ours, last } = await onShow(c);
  const ok = same(ours, want);
  // The tool must be right at once; how long Lightroom took is kept for whoever reads a failure.
  const late: Json[] = [];
  for (let i = 0; !ok && i < 5; i++) {
    await new Promise((r) => setTimeout(r, LATER_MS));
    late.push({ ms: Math.round(performance.now() - start), ours: (await onShow(c)).ours });
    if (same(late.at(-1)?.["ours"], want)) break;
  }
  const said = (last["library_filter"] as Json | undefined)?.["on"];
  return { ok: j["code"] === undefined && ok && said === (args["clear"] !== true), detail: { args, j, set_ms, ours, want, last, ...(late.length > 0 ? { late } : {}) } };
}

/** The filter there was and how to open again what was open, per run, for the cleanup. */
const was = new WeakMap<object, { filter: Json; undo: unknown }>();

/** All Photographs open, the filter there kept, then off, and one of the photos selected. Throws before the filter is touched when it cannot be kept. */
async function prepare(c: PhotoCheck): Promise<void> {
  // lr_show_photos is pull request 443's: an engine without it goes on with what is open.
  const opened = await call(c.tools, "lr_show_photos", { source: "all_photographs" });
  if (opened["code"] !== undefined && opened["code"] !== "NO_SUCH_TOOL") throw new Error(`All Photographs could not be opened: ${JSON.stringify(opened)}`);
  const { filter, filter_error } = await c.client.request("get_active_sources", {});
  if (filter === undefined) throw new Error(`The Library filter could not be read (${filter_error ?? "no answer"}), so it was not changed.`);
  was.set(c.tools, { filter, undo: opened["undo"] });
  const off = await setFilter(c, { clear: true });
  if (off["code"] !== undefined) throw new Error(`The Library filter could not be cleared: ${JSON.stringify(off)}`);
  await c.client.request("select_photo", { uuid: c.photos[0] as string }).catch((err: unknown) => {
    throw new Error(`The check's photos are not on show (${String(err)}). Click All Photographs in the Catalog panel of the Library, then run this again.`);
  });
}

async function steps(c: PhotoCheck): Promise<void> {
  const [one, two, three] = c.photos as [string, string, string];
  await prepare(c);
  await step(c, "the filter off, one photo selected: the filmstrip lists all three", async () => {
    const j = await setFilter(c, { clear: true });
    const back = undoOf(j);
    const { ours, last } = await onShow(c);
    return { checks: { "the earlier filter is named": back !== null, "off": on(j) === false, "all three on show": same(ours, [0, 1, 2]) }, detail: { j, ours, last } };
  });
  await step(c, "by stars: at least, at most, exactly", async () => {
    await call(c.tools, "lr_set_rating", { uuids: [one], rating: 5 });
    await call(c.tools, "lr_set_rating", { uuids: [two], rating: 3 });
    const least = await shows(c, { stars: 3 }, [0, 1]);
    const most = await shows(c, { stars: 3, stars_match: "at_most" }, [1, 2]);
    const exact = await shows(c, { stars: 3, stars_match: "exactly" }, [1]);
    const none = await shows(c, { stars: 0, stars_match: "exactly" }, [2]);
    return { checks: { "at least 3": least.ok, "at most 3": most.ok, "exactly 3": exact.ok, "no stars": none.ok }, detail: { least, most, exact, none } };
  });
  await step(c, "by color label, each color, and without one", async () => {
    const seen: Json = {};
    const checks: Record<string, boolean> = {};
    for (const color of COLORS) {
      await call(c.tools, "lr_set_color_label", { uuids: [three], label: color });
      const r = await shows(c, { labels: [color] }, [2]);
      [checks[`label ${color}`], seen[color]] = [r.ok, r.detail];
    }
    const none = await shows(c, { labels: ["none"] }, [0, 1]);
    return { checks: { ...checks, "label none": none.ok }, detail: { ...seen, none } };
  });
  await step(c, "by flag: picks, rejects, without a flag, and picks with stars", async () => {
    await call(c.tools, "lr_set_flag", { uuids: [one], flag: "pick" });
    await call(c.tools, "lr_set_flag", { uuids: [two], flag: "reject" });
    const pick = await shows(c, { flag: "pick" }, [0]);
    const reject = await shows(c, { flag: "reject" }, [1]);
    const none = await shows(c, { flag: "none" }, [2]);
    const both = await shows(c, { flag: "pick", stars: 3 }, [0]);
    return { checks: { picks: pick.ok, rejects: reject.ok, "without a flag": none.ok, "picks with stars": both.ok }, detail: { pick, reject, none, both } };
  });
  await step(c, "by text, with stars, and a filter that replaces another", async () => {
    const text = await shows(c, { text: `${c.prefix}-1` }, [0]);
    const both = await shows(c, { text: c.prefix, stars: 3 }, [0, 1]);
    const replaced = await shows(c, { stars: 5 }, [0]);
    const info = await call(c.tools, "lr_get_catalog_info", {});
    return { checks: { "by text": text.ok, "text and stars": both.ok, "the text is gone": replaced.ok, "lr_get_catalog_info says it is on": on(info) === true }, detail: { text, both, replaced, info } };
  });
  await step(c, "the filter bar hidden and shown, the filter unchanged", async () => {
    const hide = await setFilter(c, { show_filter_bar: false });
    const show = await setFilter(c, { show_filter_bar: true });
    const { ours } = await onShow(c);
    return { checks: { hidden: hide["code"] === undefined, shown: show["code"] === undefined, "still 5 stars": same(ours, [0]) }, detail: { hide, show, ours } };
  });
  await step(c, "undo puts a filter back exactly", async () => {
    const j = await setFilter(c, { labels: ["green"], text: "none has this" });
    const back = await setFilter(c, undoOf(j) ?? {});
    const { ours } = await onShow(c);
    return { checks: { "none on show, then as before": back["code"] === undefined && same(ours, [0]) }, detail: { j, back, ours } };
  });
}

/** The user's own filter back; answers what is left. */
async function cleanup(c: PhotoCheck): Promise<string | null> {
  const kept = was.get(c.tools);
  if (kept === undefined) return null;
  was.delete(c.tools);
  const j = await setFilter(c, { restore: kept.filter });
  // The filter of All Photographs first, then what was open before with its own: each source has one [handle: docs\reports\phase11\SHOW-358-374.md "Observed"].
  const back = kept.undo === undefined ? {} : await undoShow(c.tools, kept.undo);
  if (back["code"] !== undefined) return `What was open before the check is not open again as it was (${String(back["message"] ?? back["code"])}): open it in the Library, and set its filter in the filter bar.`;
  return j["code"] === undefined ? null : "The Library filter you had is not back: set it in the filter bar (Library, the \\ key).";
}

export const FILTER_CHECK: PhotoCheckPlan = {
  id: "filter",
  title: "Library filter and filmstrip check",
  count: 3,
  needs: (client) => refusedAs(client, "set_view_filter", {}, /needs filter or show_bar/),
  steps,
  cleanup,
};
