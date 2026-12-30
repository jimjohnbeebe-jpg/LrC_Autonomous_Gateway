// lr_suggest_corrections (issue #309 group 3; upstream's suggest_corrections [upstream claim: Automaat/lightroom-mcp@c1cda03
// server/src/corrections.ts suggestCorrections]): dust, a tilted horizon and two leaning verticals found in one EXACT
// export of a photo (metrics\correction-features.ts), marked on it (preview\overlay.ts). Nothing is written. Upstream
// reads the cached preview and so guards against a stale crop; the export follows the photo as it is.
//
// What can be handed on is checked with the code that will take it, and left out with the reason when it would be
// refused: `lr_set_upright_guides` in the preview's frame (params\upright.ts uprightWrite), and `lr_crop` as the whole crop
// it sets (params\crop-frame.ts cropSettings): the crop the photo has, turned further by the horizon's angle. A crop
// turned clockwise by the angle at which the horizon falls to the right has its top edge along the horizon, so the
// sign is the same [handle: tests\suggest-corrections.test.ts "levels the horizon"]; in Lightroom too [handle: docs\reports\phase11\REVIEW-309.md run 1].

import { z } from "zod";
import { findCorrections, type Doubt, type Line, type NoVerticals, type PickTwo, type Verticals } from "../metrics/index.js";
import { cropFrame, cropSettings, cropView, transformOn, uprightWrite, type CropFrame, type SdkSettings } from "../params/index.js";
import { letterOf, markCorrections } from "../preview/index.js";
import { toToolError } from "./errors.js";
import { DEFAULT_LONG_EDGE, PREVIEW_QUALITY, describe, ms, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type SuggestCorrectionsArgs = { uuid: string };
type Size = { width: number; height: number };

const sizeSchema = z.object({ width: z.number().positive(), height: z.number().positive() });
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const rounded = (l: Line): Line => ({ x1: r4(l.x1), y1: r4(l.y1), x2: r4(l.x2), y2: r4(l.y2) });

/** `make()` under `name`, or `not_usable` with why the other tool would refuse it. */
function handOn(name: string, make: () => unknown): Record<string, unknown> {
  try {
    return { [name]: make() };
  } catch (err) {
    return { not_usable: toToolError(err).message };
  }
}

/** lr_crop's arguments that level the horizon and keep the photo's crop. */
function levelled(frame: CropFrame, size: Size | null, degrees: number): Record<string, unknown> {
  if (!size) return { not_usable: "Lightroom did not give the photo's pixel size, which a crop needs." };
  return handOn("lr_crop", () => {
    const now = cropView(frame, size);
    const { x, y, w, h } = now.box;
    // cropView rounds to 6 decimals, which can put a crop at the photo's edge just past it.
    const args = { box: { x: Math.max(0, x), y: Math.max(0, y), w: Math.min(w, 1 - Math.max(0, x)), h: Math.min(h, 1 - Math.max(0, y)) }, angle: Math.round((now.angle + degrees) * 100) / 100 };
    cropSettings(args, frame, size);
    return args;
  });
}

export type Guides = { lines: Line[]; confidence: number; lr_set_upright_guides?: { guides: Line[] }; not_usable?: string };

const WHY: Record<Doubt, string> = {
  chance: "too few lines agree to say which belong to a building, and there may be none",
  mixed: "many lines, or a long one, do not lean as the others do",
  steep: "the building is seen from far below or above, where one that is bent or tilted by design looks the same as a straight one",
  buildings: "the lines lean different ways, as buildings that lean differently do",
};

export type Offer = { reason: string; lines: Array<{ line: string } & Line> };
/** Single lines to pick two from, each under the letter it has on the picture, and what to pick. */
export const offer = (p: PickTwo): Offer => ({
  reason:
    `Not sure: ${WHY[p.why]}. Look at the lettered lines on the picture and pick two that lie on walls or window columns of ONE building, both vertical in reality and far apart; not a pole, a tree or a gap. ` +
    "If the buildings lean differently, ask the user which one shall stand upright: one correction cannot do it for all. If no two fit, read two off the preview, or leave the photo as it is.",
  lines: p.lines.map((l, i) => ({ line: letterOf(i), ...rounded(l) })),
});

/** Why guides read from this preview would be wrong, or null. */
export function warped(sdk: SdkSettings): string | null {
  const on = transformOn(sdk);
  return on.length > 0 ? `Transform is on (${on.join(", ")}), so this preview is already warped and guides read from it would be wrong: turn it off first, then call again.` : null;
}

/** The verticals as lr_set_upright_guides takes them, or why it would not. Also its own `suggest` (tools-upright-suggest.ts). */
export function uprightGuides(frame: CropFrame, sdk: SdkSettings, found: Verticals): Guides {
  const guides = found.lines.map(rounded);
  const why = warped(sdk);
  const usable = why ? { not_usable: why } : handOn("lr_set_upright_guides", () => (uprightWrite(frame, guides), { guides }));
  return { lines: guides, confidence: found.confidence, ...usable };
}

/** Why no two verticals were found, with what was seen, for the answer. */
export function noVerticals(m: NoVerticals): { reason: string; seen: Omit<NoVerticals, "why"> } {
  const { why, ...seen } = m;
  const lines = `${m.pieces} straight lines near the vertical`;
  const reason = {
    no_lines: m.pieces === 0 ? "No straight edges near the vertical were found." : `${lines} were found, but none long enough to be a guide.`,
    one_side: `${lines} were found but no two far enough apart (10 % of the width) for two guides.`,
    straight: `${lines} were found and ${m.agree} agree: the walls are already straight.`,
  }[why];
  return { reason: why === "straight" ? reason : `${reason} If the photo has leaning walls, read the guides off the preview yourself.`, seen };
}

export function suggestCorrections(ctx: ToolContext, args: SuggestCorrectionsArgs): Promise<ToolOutput> {
  return run(ctx, "lr_suggest_corrections", args, async () => {
    await ctx.deps.ensureBridge();
    const look = async (): Promise<ToolOutput> => {
      const started = performance.now();
      const { client, previews } = ctx.deps;
      const sdk = (await client.request("get_settings", { photo_uuid: args.uuid })).settings;
      const size = sizeSchema.safeParse(await client.request("get_context", { photo_uuid: args.uuid }));
      const preview = await previews.render({ longEdge: DEFAULT_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: args.uuid });
      const found = await findCorrections(preview.jpeg);
      const frame = cropFrame(sdk, size.success ? size.data : null);
      const { horizon, verticals } = found;
      const dust = found.dust.map((s) => ({ x: r4(s.x), y: r4(s.y), radius: r4(s.radius), confidence: s.confidence }));
      const json = {
        ok: true,
        ...describe(preview),
        dust,
        horizon: horizon ? { line: rounded(horizon.line), degrees: horizon.degrees, confidence: horizon.confidence, ...levelled(frame, size.success ? size.data : null, horizon.degrees) } : null,
        verticals: verticals ? uprightGuides(frame, sdk, verticals) : null,
        ...(found.pick_two ? { pick_two: warped(sdk) ? { not_usable: warped(sdk) } : offer(found.pick_two) } : {}),
        ...(found.no_verticals ? { no_verticals: noVerticals(found.no_verticals) } : {}),
        timings: { total_ms: ms(started) },
      };
      const image = await markCorrections(preview.jpeg, found, { width: preview.width, height: preview.height, quality: PREVIEW_QUALITY });
      return { json, image, log: { uuid: preview.uuid, dust: dust.length, horizon: horizon?.degrees ?? null, verticals: verticals !== null, timings: json.timings } };
    };
    return ctx.sessions ? ctx.sessions.whenIdle("lr_suggest_corrections", look) : look();
  });
}
