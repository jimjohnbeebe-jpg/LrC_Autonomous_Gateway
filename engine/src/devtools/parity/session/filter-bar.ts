// What `npm run filter:check` cannot see: whether the filter bar is on the screen, and whether a new filter takes out a flag
// condition the user clicked on, which the engine asks for with the text "<nil>" (GitHub issue #375). It does
// [handle: docs\reports\phase11\FILTER-375-370.md "Observed", Jim's session].

import type { Json } from "../../library-check.js";
import { undoShow } from "../../show-undo.js";
import type { Kit, ParityCheck } from "../check.js";

const yes = (answer: string): boolean => /^y/i.test(answer);

/** Jim clicks the pick flag on, a star filter follows: what `still_on` says against what Jim sees. The filter there was is put back. */
async function flagByHand(kit: Kit): Promise<void> {
  const [flagged, starred] = await kit.photos(["20260907-_OZ80093.jpg", "20260907-_OZ80093.jpg"]);
  await kit.call("lr_set_flag", { uuids: [flagged?.uuid], flag: "pick" });
  await kit.call("lr_set_rating", { uuids: [starred?.uuid], rating: 5 });
  const opened = await kit.call("lr_show_photos", { source: "all_photographs", view: "grid" });
  const { filter: was } = await kit.client.request("get_active_sources", {});
  if (was === undefined) throw new Error("the Library filter could not be read, so it was not changed");
  try {
    await kit.step("a flag filter clicked by hand, then a star filter from the tool", async () => {
      await kit.call("lr_set_library_filter", { clear: true, show_filter_bar: true });
      const clicked = await kit.ask("In the filter bar above the grid, click Attribute, then click the white pick flag so that it is lit. Is it lit?");
      const { filter: byHand } = await kit.client.request("get_active_sources", {});
      const set = await kit.call("lr_set_library_filter", { stars: 5 });
      const { filter: after } = await kit.client.request("get_active_sources", {});
      const gone = await kit.ask("Look at the filter bar again. Is the pick flag no longer lit?");
      const visible = await kit.ask("Is at least one photo with five stars on show in the grid?");
      const still = Array.isArray(set["still_on"]) && set["still_on"].includes("pick");
      kit.finding("the pick condition as Lightroom gives it, clicked on and after the star filter", { clicked_on: byHand?.["pick"], after: after?.["pick"] });
      kit.finding("<nil> takes out a flag condition the user set", yes(clicked) ? yes(gone) : "not tried: the flag was not lit");
      return {
        checks: { "the flag was lit": yes(clicked), "the star filter was set": set["code"] === undefined, "still_on says what Jim sees": still === !yes(gone), "five-star photos on show, unless the flag stayed": yes(visible) || still },
        detail: { by_hand: byHand, set, after, clicked, gone, visible },
      };
    });
  } finally {
    const back = await kit.call("lr_set_library_filter", { restore: was });
    // Then what was open before, with the filter it had.
    const open = await undoShow(kit.tools, opened["undo"]);
    for (const j of [back, open]) if (j["code"] !== undefined) throw new Error(`the Library filter was not put back: ${JSON.stringify(j).slice(0, 300)}`);
  }
}

export const check: ParityCheck = {
  title: "the Library filter bar hidden and shown, and a flag filter set by hand",
  issues: [375],
  asks: true,
  run: async (kit) => {
    await kit.ask("Press G in Lightroom, for the grid. Is it open?");
    for (const [show, question] of [[false, "Is the filter bar above the grid gone?"], [true, "Is the filter bar above the grid there again?"]] as const) {
      await kit.step(show ? "the bar shown" : "the bar hidden", async () => {
        const detail = await kit.call("lr_set_library_filter", { show_filter_bar: show });
        const seen = await kit.ask(question);
        return { checks: { "no refusal": detail["code"] === undefined, "Jim sees it": /^y/i.test(seen) }, detail: { detail, seen } };
      });
    }
    await flagByHand(kit);
  },
};
