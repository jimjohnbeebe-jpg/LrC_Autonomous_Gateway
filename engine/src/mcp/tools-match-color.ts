// lr_match_color (GitHub issue #427): "make this dress the same red in all these photos". One color is measured on an even
// patch in a reference photo; in each other photo a Point Color swatch of that photo's own color is added and changed, the
// photo rendered and measured again, until the difference is small, stops shrinking or the render limit is reached
// (metrics\color-match.ts). The target is always a color measured in a photo, never a number, so skin can be made
// consistent but not pushed to an "ideal" tone. One snapshot per photo, taken before the first change; a photo that did
// not get closer is put back from it. The writes are lr_edit_point_colors' own (PointColors.lua). WORKED in Lightroom 16.1 [handle: docs/reports/phase11/COLOR-MATCH-427.md].

import { CALL_BUDGET_MS } from "../library/index.js";
import { ColorSearch, GRAY_CHROMA, changedElsewhere, swatchSource, type Lab, type Patch, type RegionBox, type Shifts } from "../metrics/index.js";
import { GLOBAL_POINT_COLORS_KEY, addedSwatch, globalPointColorsOf, globalSwatchRequest, pointColorsTook, roundedSwatch, type PointColorsOp, type SdkSettings } from "../params/index.js";
import { MAX_SHEET_CELLS, choosePatches, contactSheet, cropRegion, measureAgain, type RenderedPreview } from "../preview/index.js";
import { callCancelled } from "./call-context.js";
import { ToolError, toToolError } from "./errors.js";
import { putBackUnless } from "./tools-develop-panels.js";
import { developTool, timeout, type Answer } from "./tools-develop.js";
import type { Budget } from "./tools-files.js";
import { leftAsIs } from "./tools-spots.js";
import { PREVIEW_QUALITY, type ToolContext, type ToolOutput } from "./tools-shared.js";

type Place = { uuid: string; box: RegionBox };
export type MatchColorArgs = { reference: Place; photos: Place[]; tolerance: number; max_renders: number; lightness: boolean; range: number };

/** So that every photo has its before and after beside the reference on the one sheet (Greptile, PR #450). */
export const MAX_MATCH_PHOTOS = Math.floor((MAX_SHEET_CELLS - 1) / 2);
/** A color is read at the size lr_get_photo_stats reads it. */
const LONG_EDGE = 800;
const SHEET_LONG_EDGE = 1600;
/** A photo keeps its change when the difference shrank by this much (CIEDE2000), about what an eye can just see [inference]. */
const WORTH_IT = 1;
/** Above this % of the rest of the picture changed, the answer says so. */
const ELSEWHERE_PCT = 5;

/**
 * How far off Lightroom may store the swatch's own color (issue #427). It only centers the range the swatch acts on, and the
 * render judges the result. Lightroom stores it with two decimals
 * [handle: docs\reports\phase11\COLOR-MATCH-427.md "Run 2"], and it is sent so (roundedSwatch): the plugin then confirms
 * the swatch at once, and this is only for a value rounded otherwise. The shifts are in the sliders' own steps of 0.01 and must hold.
 */
const SOURCE_OFF = { src_hue: 0.05, src_sat: 0.02, src_lum: 0.02 };

type Reading = { preview: RenderedPreview; patch: Patch; lab: Lab };
type Source = ReturnType<typeof swatchSource>;
/** `asked`, `stored`: the swatch's own color, as sent and as Lightroom has it. */
type Written = { r: Answer; index: number; asked?: Source; stored?: Partial<Source> };

async function readPlace(ctx: ToolContext, { uuid, box }: Place, known?: Patch): Promise<Reading> {
  const preview = await ctx.deps.previews.render({ longEdge: LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
  const patch = known ?? (await choosePatches(preview, [box]))[0];
  if (!patch) throw new ToolError("INVALID_ARGUMENTS", `The box on ${uuid} is too small to read a color from. Give a larger one.`, false, { uuid });
  const region = (await measureAgain(preview, [{ label: "color", box, patch: patch.box }])).regions[0];
  if (!region) throw new Error("the box was not measured");
  return { preview, patch, lab: region.lab };
}

const round = (v: number): number => Math.round(v * 10) / 10;
const shown = ([hue_shift, sat_scale, lum_scale]: Shifts) => ({ hue_shift, sat_scale, lum_scale });
const chroma = (c: Lab): number => Math.hypot(c.a, c.b);

/** Adds the swatch, or changes the one added, and checks that Lightroom stored just that. Throws when it did not. */
async function writeShifts(ctx: ToolContext, uuid: string, name: string, had: SdkSettings, last: Written | null, shifts: Shifts, source: ReturnType<typeof swatchSource>, range: number): Promise<Written> {
  const op: PointColorsOp = last ? { action: "update", index: last.index, swatch: shown(shifts) } : roundedSwatch({ action: "add", swatch: { ...source, ...shown(shifts), range_amount: range } });
  const before = globalPointColorsOf(had);
  const snapshot_id = last?.r.snapshot?.id;
  const r = await ctx.deps.client.request("edit_point_colors", { photo_uuid: uuid, snapshot_name: name, ...(snapshot_id ? { snapshot_id } : {}), swatches: globalSwatchRequest(op, before, last ? undefined : SOURCE_OFF) }, timeout);
  const after = globalPointColorsOf(r.read_back);
  const kept = { ...r, snapshot: last?.r.snapshot ?? r.snapshot };
  if (r.status === "failed" || r.status === "skipped" || !pointColorsTook(before, after, op, SOURCE_OFF)) throw new NotStored(kept, r.reason ?? `Lightroom did not store the Point Color change as asked: ${JSON.stringify({ asked: op, stored: after })}`);
  const index = last?.index ?? addedSwatch(before, after, op.swatch ?? {}, SOURCE_OFF);
  return { r: kept, index, asked: last?.asked ?? source, stored: sourceOf(after[index - 1]) };
}

const sourceOf = (s: ReturnType<typeof globalPointColorsOf>[number] | undefined): Partial<Source> => ({ ...(s?.src_hue !== undefined ? { src_hue: s.src_hue } : {}), ...(s?.src_sat !== undefined ? { src_sat: s.src_sat } : {}), ...(s?.src_lum !== undefined ? { src_lum: s.src_lum } : {}) });

class NotStored extends Error {
  readonly answer: Answer;
  constructor(answer: Answer, reason: string) {
    super(reason);
    this.answer = answer;
  }
}

type Match = { status: "matched" | "closer" | "put_back" | "already" | "too_gray"; reason?: string };

/** The tries on one photo, from its first reading `first`; the search with its best, the render at that best, and why it stopped. */
async function tries(ctx: ToolContext, args: MatchColorArgs, place: Place, name: string, before: SdkSettings, first: Reading, target: Lab) {
  const search = new ColorSearch(target, first.lab, args.lightness);
  const source = swatchSource(first.lab);
  let [last, at, best, renders]: [Written | null, Shifts, Reading, number] = [null, [0, 0, 0], first, 1];
  const write = async (shifts: Shifts) => {
    last = await writeShifts(ctx, place.uuid, name, last?.r.read_back ?? before, last, shifts, source, args.range);
    at = shifts;
  };
  let stopped = "";
  try {
    while (stopped === "") {
      const shifts = search.best.difference <= args.tolerance ? null : search.next();
      if (search.best.difference <= args.tolerance) stopped = "matched";
      else if (renders >= args.max_renders) stopped = `the limit of ${args.max_renders} renders was reached`;
      else if (search.stalled >= 2 || shifts === null) stopped = "more changes did not bring it closer";
      else if (callCancelled()) stopped = "the call was cancelled";
      else {
        await write(shifts);
        const now = await readPlace(ctx, place, first.patch);
        renders++;
        search.measured(shifts, now.lab);
        if (search.best.shifts === shifts) best = now;
      }
    }
    // The last try is not always the best one. Its color was measured at just these shifts, so it is not rendered again.
    if (first.lab !== search.best.lab && at.join() !== search.best.shifts.join()) await write(search.best.shifts);
    return { search, last: last as Written | null, best, renders, stopped, failure: null, stays: false };
  } catch (err) {
    const kept = err instanceof NotStored ? err.answer : (last as Written | null)?.r;
    if (!kept?.snapshot) throw err; // nothing was written
    // Skipped after an earlier change: the user changed the swatches or opened another photo, so nothing is written over that.
    return { search, last: { r: kept, index: 0 }, best, renders, stopped, failure: toToolError(err).message, stays: kept.status === "skipped" };
  }
}

async function matchOne(ctx: ToolContext, args: MatchColorArgs, place: Place, reference: Reading, before: SdkSettings, name: string, cells: Cells): Promise<Answer> {
  ctx.deps.map.fromSdk(before); // refuses a process version the map does not read, before anything is sent
  const first = await readPlace(ctx, place);
  const unwritten = (m: Match, difference: number): Answer => ({ uuid: place.uuid, ...m, read_back: before, ms: 0, difference: { before: round(difference), after: round(difference) }, renders: 1 });
  const start = new ColorSearch(reference.lab, first.lab, args.lightness).best.difference;
  await cells.add(place, "before", first.preview);
  if (start <= args.tolerance) return unwritten({ status: "already" }, start);
  if (chroma(first.lab) < GRAY_CHROMA) return unwritten({ status: "too_gray", reason: "The color in the box is close to gray, which Point Color has no hue to select by. White balance or a mask may do it." }, start);

  const { search, last, best, renders, stopped, failure, stays } = await tries(ctx, args, place, name, before, first, reference.lab);
  const after = search.best.difference;
  const numbers = { difference: { before: round(start), after: round(after) }, lab: { reference: reference.lab, before: first.lab, after: search.best.lab }, renders };
  if (!last) return unwritten({ status: "put_back", reason: "No change of Point Color was found that would bring it closer; nothing was written." }, start);
  if (stays) return { ...leftAsIs(last.r), ...numbers, difference: { before: round(start), after: null, best: round(after) } };
  const keep = failure === null && (after <= args.tolerance || start - after >= WORTH_IT);
  if (!keep) {
    const why = failure ?? `the color did not get closer (${stopped})`;
    const back = await putBackUnless(ctx, before, (s) => s[GLOBAL_POINT_COLORS_KEY] ?? [], { ...last.r, status: "failed", reason: why }, null);
    return { ...back, status: failure === null ? "put_back" : "failed", ...numbers, difference: { before: round(start), after: back["put_back"] === true ? round(start) : null, best: round(after) } };
  }
  await cells.add(place, "after", best.preview);
  const elsewhere = await changedElsewhere(first.preview.jpeg, best.preview.jpeg, place.box);
  return {
    ...last.r,
    status: after <= args.tolerance ? "matched" : "closer",
    ...(after <= args.tolerance ? {} : { reason: `Not within ${args.tolerance}: ${stopped}.` }),
    ...numbers,
    swatch: { index: last.index, ...shown(search.best.shifts), source: { asked: last.asked, stored: last.stored } },
    elsewhere_changed_pct: elsewhere,
    ...(elsewhere > ELSEWHERE_PCT ? { elsewhere_note: `${elsewhere}% of the picture outside the box changed too, since Point Color works on every place with this color. Look at skin and other things of that color; a smaller \`range\`, or lr_edit_mask \`point_colors\` on a mask of the object, keeps it there.` } : {}),
    decoded: { point_colors: { before: globalPointColorsOf(before), after: globalPointColorsOf(last.r.read_back) } },
  };
}

/** The boxes cut out for the sheet: the reference first, then each photo before and after. */
class Cells {
  readonly list: Array<{ image: Buffer; label: string }> = [];
  private readonly names: Map<string, number>;
  constructor(photos: readonly Place[]) {
    this.names = new Map(photos.map((p, i) => [p.uuid, i + 1]));
  }
  async add({ uuid, box }: Place, what: string, preview: RenderedPreview): Promise<void> {
    const n = this.names.get(uuid);
    this.list.push({ image: (await cropRegion(preview.jpeg, box, { longEdge: 400, quality: PREVIEW_QUALITY })).jpeg, label: n === undefined ? what : `${n} ${what}` });
  }
}

export async function matchColor(ctx: ToolContext, args: MatchColorArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  const places = new Map(args.photos.map((p) => [p.uuid, p]));
  const cells = new Cells(args.photos);
  // Read once, inside the call's queue; a reference that cannot be read fails every photo with its own message, before any write.
  let reading: Promise<Reading> | null = null;
  let measured: Lab | null = null;
  const reference = () => (reading ??= readPlace(ctx, args.reference).then(async (r) => (await cells.add(args.reference, "reference", r.preview), (measured = r.lab), r)));
  const out = await developTool(ctx, "lr_match_color", args, [...places.keys()], "pre-color-match", budget, async (uuid, before, name) =>
    matchOne(ctx, args, places.get(uuid) as Place, await reference(), before, name, cells),
  );
  const left = out.json["not_yet"] as string[] | undefined;
  const json = {
    ...out.json,
    reference: { uuid: args.reference.uuid, lab: measured as Lab | null },
    ...(left ? { next: `Time is up for this call: call again with the same reference and only the photos in not_yet (${left.length}).` } : {}),
  };
  if (cells.list.length < 2) return { ...out, json };
  const sheet = await contactSheet(cells.list, { longEdge: SHEET_LONG_EDGE, quality: PREVIEW_QUALITY });
  return { ...out, json: { ...json, sheet: { note: "The boxes, cut out: the reference, then each photo by its number in `photos` as given, before and after.", width: sheet.width, height: sheet.height } }, image: sheet.jpeg };
}
