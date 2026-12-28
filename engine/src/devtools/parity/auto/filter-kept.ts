// Issue #467: the user's Library filter after each kind of tool that opens another source and goes back. A collection of
// the check's own is open with a five-star filter on and its one photo selected; the photos the tools work on are outside it.
// Lightroom turns a filter off when its source is left [handle: docs\reports\phase11\SHOW-358-374.md "Observed"].
// Report: docs\reports\phase11\FILTER-KEPT-467.md.

import { filterWords } from "../../../mcp/view-filter.js";
import type { Json } from "../../library-check.js";
import { undoShow } from "../../show-undo.js";
import type { Kit, ParityCheck } from "../check.js";

const JPEG = "20260907-_OZ80093.jpg";
const RAW = "20260906-_OZ80005.NEF";
const COLLECTION = "AVGparity filter";
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What the user has in front of them. */
async function screen(kit: Kit): Promise<{ sources: unknown; filter: string[]; selected: unknown[] }> {
  const { sources, filter } = await kit.client.request("get_active_sources", {});
  const { photos } = await kit.client.request("get_selection", {});
  return { sources: sources.map((s) => [s.kind, s.id]), filter: filterWords(filter ?? {}), selected: photos.map((p) => p.uuid) };
}

async function measure(kit: Kit, id: unknown, mine: string, outside: string[], gone: string, raw: string): Promise<void> {
  const open = async (): Promise<Json> => {
    await kit.call("lr_show_photos", { collection_id: id, uuids: [mine], view: "grid" });
    return kit.call("lr_set_library_filter", { stars: 5 });
  };
  const tools: ReadonlyArray<[what: string, name: string, args: Json, moves: boolean]> = [
    ["a preview of a photo outside", "lr_get_preview", { uuid: outside[0] }, false],
    ["a Develop command on one photo outside", "lr_apply_auto", { uuids: [outside[0]], tone: true }, true],
    ["a batch of two photos outside", "lr_apply_auto", { uuids: outside, white_balance: true }, true],
    ["Denoise on a raw outside", "lr_apply_denoise", { uuids: [raw], amount: 30 }, true],
    ["two edits compared on the photo that is open", "lr_compare_edits", { uuid: mine, variants: [{ label: "A", settings: { Exposure2012: 0.5 } }, { label: "B", settings: { Exposure2012: -0.5 } }] }, true],
    ["a photo outside removed from the catalog", "lr_remove_photos", { uuids: [gone], confirm: true }, true],
  ];
  for (const [what, name, args, moves] of tools) {
    await kit.step(`${what}: what is open, its filter and the selection are as before`, async () => {
      const set = await open(); // each tool from the same start, whatever the one before left
      const before = await screen(kit);
      const from = performance.now();
      const answer = await kit.call(name, args);
      const ms = Math.round(performance.now() - from);
      const after = await screen(kit);
      kit.finding(what, { filter: after.filter, filter_restored: answer["filter_restored"] ?? "not said", ms });
      return {
        checks: {
          "the filter was on": set["code"] === undefined && same(before.filter, ["5 stars or more"]),
          "the tool did its work": answer["code"] === undefined,
          "the same source": same(after.sources, before.sources),
          "the filter is on": same(after.filter, before.filter),
          "the same photo selected": same(after.selected, before.selected) && same(before.selected, [mine]),
          "the answer says so": moves ? answer["filter_restored"] === true : answer["filter_restored"] === undefined,
        },
        detail: { before, after, ms, answer },
      };
    });
  }
}

export const check: ParityCheck = {
  title: "the user's Library filter stays on after tools that open another source",
  issues: [467],
  run: async (kit) => {
    const [mine, one, two, gone, raw] = (await kit.photos([JPEG, JPEG, JPEG, JPEG, RAW])).map((p) => p.uuid) as [string, string, string, string, string];
    await kit.call("lr_set_rating", { uuids: [mine], rating: 5 });
    const opened = await kit.call("lr_show_photos", { source: "all_photographs", view: "grid" });
    await kit.call("lr_delete_collection", { collection: COLLECTION, confirm: true }); // one a run that was cut off left
    const { id, ...rest } = await kit.call("lr_create_collection", { name: COLLECTION });
    if (typeof id !== "number") throw new Error(`the collection was not made: ${JSON.stringify(rest).slice(0, 300)}`);
    try {
      await kit.call("lr_add_to_collection", { collection_id: id, uuids: [mine] });
      await measure(kit, id, mine, [one, two], gone, raw);
    } finally {
      const back = await undoShow(kit.tools, opened["undo"]);
      const deleted = await kit.call("lr_delete_collection", { collection_id: id, confirm: true });
      if (back["code"] !== undefined || deleted["deleted"] !== true) throw new Error(`not put back: ${JSON.stringify({ back: back["message"], deleted: deleted["message"] }).slice(0, 400)}`);
    }
  },
};
