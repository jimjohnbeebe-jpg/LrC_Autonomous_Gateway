// lr_set_upright_guides with `suggest` (GitHub issue #364): the leaning verticals of up to 20 photos, found as lr_suggest_corrections
// finds them (metrics\leaning-lines.ts), marked on one sheet and handed back as `items` for the call that sets them.
// Nothing is written: a pole or a tree can look like a wall, so the user or the AI looks at the lines first.

import { findCorrections, type Corrections } from "../metrics/index.js";
import { contactSheet, markCorrections } from "../preview/index.js";
import { frameFor } from "../session/crop.js";
import { noVerticals, uprightGuides } from "./tools-corrections.js";
import { eachInBudget, type Budget } from "./tools-files.js";
import { DEFAULT_LONG_EDGE, PREVIEW_QUALITY, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export const MAX_SUGGEST = 20;

export function suggestGuides(ctx: ToolContext, uuids: readonly string[], budget: Budget): Promise<ToolOutput> {
  return run(ctx, "lr_set_upright_guides", { uuids, suggest: true }, async () => {
    await ctx.deps.ensureBridge();
    const { client, previews } = ctx.deps;
    const photos: Array<Record<string, unknown> & { uuid: string }> = [];
    const items: Array<{ uuid: string; guides: unknown }> = [];
    const unsure: typeof items = [];
    const cells: Array<{ image: Buffer; label: string }> = [];
    const look = async (): Promise<ToolOutput> => {
      const { failed, left } = await eachInBudget(uuids, budget, () => photos, async (uuid, i) => {
        const sdk = (await client.request("get_settings", { photo_uuid: uuid })).settings;
        const frame = await frameFor(sdk, () => client.request("get_context", { photo_uuid: uuid }));
        const preview = await previews.render({ longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
        const { verticals, no_verticals } = await findCorrections(preview.jpeg);
        const only: Corrections = { dust: [], horizon: null, verticals };
        cells.push({ image: await markCorrections(preview.jpeg, only, { width: preview.width, height: preview.height, quality: PREVIEW_QUALITY }), label: `${i + 1}${verticals ? (verticals.uncertain ? " UNCERTAIN" : "") : no_verticals?.why === "straight" ? " STRAIGHT" : " NO LINES"}` });
        if (no_verticals) photos.push({ uuid, status: no_verticals.why === "straight" ? "straight" : "nothing_found", ...noVerticals(no_verticals) });
        if (!verticals) return;
        const { lines, confidence, uncertain, lr_set_upright_guides: ready, not_usable } = uprightGuides(frame, sdk, verticals);
        if (ready) (uncertain ? unsure : items).push({ uuid, guides: ready.guides });
        photos.push({ uuid, status: !ready ? "not_usable" : uncertain ? "uncertain" : "suggested", ...((not_usable ?? uncertain) ? { reason: not_usable ?? uncertain } : {}), guides: lines, confidence });
      });
      const sheet = cells.length > 0 ? await contactSheet(cells, { longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY }) : null;
      const json = {
        photos,
        items,
        ...(unsure.length > 0 ? { uncertain_items: unsure } : {}),
        failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
        next: "Nothing was written. Look at the lines on each photo: they must lie on edges that are vertical in reality. Then call again with `items`, without the wrong ones." + (unsure.length > 0 ? " Show the user the photos marked UNCERTAIN and ask about each; add its entry from `uncertain_items` only after a yes." : ""),
        ...(left.length > 0 ? { not_yet: left, not_yet_note: `Time is up for this call: call again with uuids = not_yet (${left.length} photos) and suggest: true.` } : {}),
      };
      return { json, ...(sheet ? { image: sheet.jpeg } : {}), log: { suggested: items.length, uncertain: unsure.length, photos: photos.length, not_yet: left.length } };
    };
    return ctx.sessions ? ctx.sessions.whenIdle("lr_set_upright_guides", look) : look();
  });
}
