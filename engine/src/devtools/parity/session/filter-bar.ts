// What `npm run filter:check` cannot see: whether the filter bar is on the screen (GitHub issue #375).

import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "the Library filter bar hidden and shown",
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
  },
};
