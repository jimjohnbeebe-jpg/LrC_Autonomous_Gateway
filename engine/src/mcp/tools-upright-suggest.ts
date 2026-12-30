// lr_set_upright_guides with `suggest` (GitHub issue #364): the leaning verticals of up to 20 photos, found as lr_suggest_corrections
// finds them (metrics\leaning-lines.ts), marked on one sheet and handed back as `items` for the call that sets them.
// Nothing is written: a pole or a tree can look like a wall, so the user or the AI looks at the lines first.

import { findCorrections } from "../metrics/index.js";
import { contactSheet, markCorrections } from "../preview/index.js";
import { frameFor } from "../session/crop.js";
import { noVerticals, offer, uprightGuides, warped } from "./tools-corrections.js";
import { eachInBudget, type Budget } from "./tools-files.js";
import { DEFAULT_LONG_EDGE, PREVIEW_QUALITY, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export const MAX_SUGGEST = 20;

export function suggestGuides(ctx: ToolContext, uuids: readonly string[], budget: Budget): Promise<ToolOutput> {
  return run(ctx, "lr_set_upright_guides", { uuids, suggest: true }, async () => {
    await ctx.deps.ensureBridge();
    const { client, previews } = ctx.deps;
    const photos: Array<Record<string, unknown> & { uuid: string }> = [];
    const items: Array<{ uuid: string; guides: unknown }> = [];
    const cells: Array<{ image: Buffer; label: string }> = [];
    const look = async (): Promise<ToolOutput> => {
      const { failed, left } = await eachInBudget(uuids, budget, () => photos, async (uuid, i) => {
        const sdk = (await client.request("get_settings", { photo_uuid: uuid })).settings;
        const frame = await frameFor(sdk, () => client.request("get_context", { photo_uuid: uuid }));
        const preview = await previews.render({ longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
        const found = await findCorrections(preview.jpeg);
        const { verticals, pick_two, no_verticals } = found;
        const label = verticals ? "" : pick_two ? " PICK TWO" : no_verticals?.why === "straight" ? " STRAIGHT" : " NO LINES";
        cells.push({ image: await markCorrections(preview.jpeg, { ...found, dust: [], horizon: null }, { width: preview.width, height: preview.height, quality: PREVIEW_QUALITY }), label: `${i + 1}${label}` });
        if (no_verticals) photos.push({ uuid, status: no_verticals.why === "straight" ? "straight" : "nothing_found", ...noVerticals(no_verticals) });
        if (pick_two) {
          const why = warped(sdk);
          photos.push({ uuid, ...(why ? { status: "not_usable", reason: why } : { status: "pick_two", ...offer(pick_two) }) });
        }
        if (!verticals) return;
        const { lines, confidence, lr_set_upright_guides: ready, not_usable } = uprightGuides(frame, sdk, verticals);
        if (ready) items.push({ uuid, guides: ready.guides });
        photos.push({ uuid, status: ready ? "suggested" : "not_usable", ...(not_usable ? { reason: not_usable } : {}), guides: lines, confidence });
      });
      const sheet = cells.length > 0 ? await contactSheet(cells, { longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY }) : null;
      const pick = photos.filter((p) => p["status"] === "pick_two").length;
      const json = {
        photos,
        items,
        failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
        next: "Nothing was written. Look at the lines on each photo: they must lie on edges that are vertical in reality. Then call again with `items`, without the wrong ones." + (pick > 0 ? " For a photo with status pick_two, do as its `reason` says, tell the user which two letters you took, and add an entry { uuid, guides: [the x1, y1, x2, y2 of both] }." : ""),
        ...(left.length > 0 ? { not_yet: left, not_yet_note: `Time is up for this call: call again with uuids = not_yet (${left.length} photos) and suggest: true.` } : {}),
      };
      return { json, ...(sheet ? { image: sheet.jpeg } : {}), log: { suggested: items.length, pick_two: pick, photos: photos.length, not_yet: left.length } };
    };
    return ctx.sessions ? ctx.sessions.whenIdle("lr_set_upright_guides", look) : look();
  });
}
