// lr_spots (GitHub issues #309 and #372): the Remove tool's spots listed, faded, deleted, moved, given another type or new
// generated results; the plugin's Spots.lua. Upstream's names for the first three: list_spots, update_spot, delete_spot
// [upstream claim: Automaat/lightroom-mcp c1cda03, server\src\tool-contracts.ts]. The variations of a generated spot are
// tools-spot-variations.ts. A change is judged from the stored settings, and a photo that does not hold it is put back
// (tools-develop-panels.ts). Moving and the types work on Lightroom 16.1; refresh is [unverified]
// (docs\reports\phase11\SPOTS-372.md).

import type { SpotAct } from "../bridge/index.js";
import {
  OPACITY_SPOT_TYPE, SPOT_TYPES, isGenerated, othersKept, reached, spotAt, spotDistance, spotOpacity, spotPrint, spotSource, spotsOf, spotsTook, storedSpots, toPhoto, toView, unitsTo, unstamped,
  type CropFrame, type SdkSettings, type SpotResponse, type SpotType, type SpotUnits,
} from "../params/index.js";
import { frameFor } from "../session/crop.js";
import { AI_WRITE_TIMEOUT_MS } from "../sync/masks.js";
import { ToolError, toToolError } from "./errors.js";
import { withHeldView } from "./held-view.js";
import { asItWas, putBackUnless, supported } from "./tools-develop-panels.js";
import { developTool, realBudget, timeout, type Answer } from "./tools-develop.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

type Point = { x: number; y: number };
export type SpotsArgs = {
  uuid: string;
  action: "list" | "set_opacity" | "delete" | "move" | "set_type" | "refresh";
  index?: number | undefined;
  id?: string | undefined;
  opacity?: number | undefined;
  to?: Point | undefined;
  move_source?: boolean | undefined;
  type?: SpotType | undefined;
  generative_ai?: boolean | undefined;
  confirm?: true | undefined;
};

export const refused = (message: string): ToolError => new ToolError("INVALID_ARGUMENTS", `${message} Nothing was changed.`, false);
/** How long Lightroom may take to generate: it asks Adobe's servers [inference: the figure]. */
export const GENERATE_SECONDS = 90;
export const generateTimeout = { timeoutMs: AI_WRITE_TIMEOUT_MS };

/** One spot of a photo as listed just now, checked against the id the caller has. */
export type Found = { uuid: string; index: number; id: string; before: SdkSettings; listed: SdkSettings[]; spot: SdkSettings };

export async function listSpots(ctx: ToolContext, uuid: string): Promise<SdkSettings[]> {
  return (await ctx.deps.client.request("list_spots", { photo_uuid: uuid }, timeout)).spots;
}

export async function findSpot(ctx: ToolContext, before: SdkSettings, args: { uuid: string; index?: number | undefined; id?: string | undefined }, action: string): Promise<Found> {
  const { uuid, index } = args;
  if (index === undefined) throw refused(`${action} needs index, from action "list".`);
  const listed = await listSpots(ctx, uuid);
  const [spot, shown] = [listed[index - 1], spotsOf(listed)[index - 1]];
  if (!spot || !shown) throw refused(`The photo has ${listed.length} spots; there is no spot ${index}.`);
  if (shown.id !== args.id) throw refused(args.id === undefined ? `${action} needs id, the spot's from action "list".` : `Spot ${index} is not the one with id ${args.id}: the spots changed since they were listed. List them again.`);
  return { uuid, index, id: shown.id, before, listed, spot };
}

export const expectOf = (spot: SdkSettings): Record<string, unknown> => unstamped([spot])[0]!;

export type Acted = Answer & { spots?: SdkSettings[] | undefined; acted?: boolean | undefined; warning?: string | undefined };
/** One call on the spot, with a snapshot unless an earlier step of the same change took it. */
export async function act(ctx: ToolContext, f: Pick<Found, "uuid" | "index">, spot: SdkSettings, name: string, call: SpotAct, snapshot: string | undefined): Promise<Acted> {
  ctx.deps.allowQuiet?.();
  return ctx.deps.client.request("act_on_spot", { photo_uuid: f.uuid, snapshot_name: name, index: f.index, expect: expectOf(spot), act: call, ...(snapshot !== undefined ? { snapshot_id: snapshot } : {}) }, call.seconds ? generateTimeout : timeout);
}

/**
 * `act` as one of several steps, `last` being the one before. What earlier steps did must not stay behind unsaid: when this
 * call throws, it answers "failed" with the first step's snapshot, so that the photo is put back; when the plugin skipped it,
 * the user changed the spots or opened another photo, so nothing is written over that (`stays`).
 */
export async function step(ctx: ToolContext, f: Found, spot: SdkSettings, name: string, call: SpotAct, last: Stepped | null): Promise<Stepped> {
  try {
    const r = await act(ctx, f, spot, name, call, last?.snapshot?.id);
    return { ...r, snapshot: r.snapshot ?? last?.snapshot, ...(last && r.status === "skipped" ? { stays: true } : {}) };
  } catch (err) {
    if (!last?.snapshot) throw err;
    return { ...last, status: "failed", reason: toToolError(err).message, spots: undefined };
  }
}
export type Stepped = Acted & { stays?: true };
/** The answer when a later step was skipped: the earlier ones are still on the photo. */
export function leftAsIs(r: Stepped): Answer {
  const { spots: _spots, acted: _acted, stays: _stays, ...answer } = r;
  return { ...answer, status: "failed", put_back: false, reason: `${r.reason ?? "Lightroom did not take the next step"}; the steps before it are still on the photo: lr_apply_snapshot with id ${r.snapshot?.id} puts back how it was` };
}

const spotsPart = (s: SdkSettings): unknown => unstamped(storedSpots(s));
/** The answer for one change: put back when `missing` names what is not there, with the spots before and after. */
async function judged(ctx: ToolContext, before: SdkSettings, r: Acted, missing: string | null): Promise<Answer> {
  const { spots: after, acted: _acted, ...answer } = r;
  const out = await putBackUnless(ctx, before, spotsPart, answer, missing);
  // Lightroom's own list, whose indices and ids the next call takes; after anything else, list again.
  const decoded = { spots: { before: spotsOf(storedSpots(before)), after: spotsOf(storedSpots(out.read_back)) } };
  return { ...out, decoded, ...(after && (out.status === "applied" || out.status === "unchanged") ? { spots: spotsOf(after) } : {}) };
}

/** Deletes a spot, or sets its opacity to `wanted`. */
async function fade(ctx: ToolContext, f: Found, name: string, wanted: number | undefined): Promise<Answer> {
  const { uuid, index, before, listed } = f;
  const spot = spotsOf(listed)[index - 1]!;
  if (wanted !== undefined && (spot.type !== OPACITY_SPOT_TYPE || spot.opacity === null)) {
    throw refused(`Spot ${index} is of type ${spot.type ?? "unknown"}; the opacity is set only on spots of type "${OPACITY_SPOT_TYPE}".`);
  }
  if (wanted !== undefined && spotsTook(listed, listed, index, wanted)) return { ...asItWas(uuid, before), spots: spotsOf(listed) };
  const r = await ctx.deps.client.request("edit_spot", { photo_uuid: uuid, snapshot_name: name, index, expect: expectOf(f.spot), ...(wanted !== undefined ? { set: spotOpacity(wanted) } : {}) }, timeout);
  // The stored list too: the controller can show a change that does not last (params\develop-panels.ts header). Its
  // order against the controller's is not known, so the spot is found there by its id.
  const stored = spotsOf(storedSpots(r.read_back));
  const same = stored.find((s) => s.id === spot.id);
  const kept = wanted === undefined ? !same && stored.length === storedSpots(before).length - 1 : same?.opacity != null && Math.abs(same.opacity - wanted) <= 0.001;
  const took = r.spots !== undefined && spotsTook(listed, r.spots, index, wanted) && kept;
  return judged(ctx, before, r, took ? null : `the ${wanted === undefined ? "deletion" : "opacity"} of spot ${index} and only that`);
}

/** Moves after the two trial ones [inference: each comes nearer by far more than half]. */
const MAX_MOVES = 4;
/** A trial of one unit that shows nothing is tried once more with this many [inference]. */
const TRIAL_UNITS = [1, 20] as const;
const place = (p: Point): Point => ({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 });

type Moving = { ctx: ToolContext; f: Found; name: string; spot: SdkSettings; last: Stepped | null };
/** What a move is of: the spot, or the place it copies from. */
type Part = { source: boolean; read: (spot: SdkSettings) => Point | null; called: string };

/**
 * Brings one part to `goal`, in 0-1 of the photo. Nothing says how far one unit goes, so it is moved a unit each way first and
 * the rest follows from where it then is (params\spot-moves.ts). Null when it is there, else what was not done.
 */
async function bring(m: Moving, part: Part, goal: Point): Promise<string | null> {
  let at = part.read(m.spot)!;
  const go = async (u: SpotUnits): Promise<boolean> => {
    const call: SpotAct = { call: "move", side: u.right < 0 ? "left" : "right", up_down: u.down < 0 ? "up" : "down", x: Math.abs(u.right), y: Math.abs(u.down), source: part.source };
    const r = (m.last = await step(m.ctx, m.f, m.spot, m.name, call, m.last));
    const now = r.spots?.[m.f.index - 1];
    const where = now && part.read(now);
    if (r.status === "failed" || r.status === "skipped" || !now || !where) return false;
    [m.spot, at] = [now, where];
    return true;
  };
  /** What one unit does, tried towards the middle of the photo, or null when it does nothing; undefined when a call failed. */
  const trial = async (axis: "right" | "down"): Promise<Point | null | undefined> => {
    const sign = (axis === "right" ? at.x : at.y) > 0.5 ? -1 : 1;
    for (const n of TRIAL_UNITS) {
      const was = at;
      if (!(await go({ right: 0, down: 0, [axis]: sign * n }))) return undefined;
      const by = { x: (at.x - was.x) / (sign * n), y: (at.y - was.y) / (sign * n) };
      if (Math.hypot(by.x, by.y) > 1e-7) return by;
    }
    return null;
  };
  const right = await trial("right");
  const down = right ? await trial("down") : right;
  if (right === null || down === null) return `a move of ${part.called}: it stays where it was`;
  let near = false;
  if (right && down) {
    const response: SpotResponse = { right, down };
    near = reached(at, goal, response);
    for (let n = 0; n < MAX_MOVES && !near; n++) {
      const units = unitsTo(at, goal, response);
      if (!units || (units.right === 0 && units.down === 0) || !(await go(units))) break;
      near = reached(at, goal, response);
    }
  }
  return near ? null : `${part.called} at that place`;
}

/** How far the source may be from where it was brought, once the spot has moved too, as a share of the photo [inference]. */
const STAYED = 0.005;
const inPhoto = (p: Point): boolean => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;

/**
 * A spot to `to`, a point of the preview, and with `along` its source as far. moveSelectedSpot does not take both at once: with
 * its last argument true the spot stayed where it was on Lightroom 16.1 [reported by the parity lead thread, run-2026-12-28T16-32-29-588Z];
 * that it moves the source alone then is an inference. So the source goes first, by calls of its own, and the spot after it:
 * that comes out right also where true moves both.
 */
async function move(ctx: ToolContext, f: Found, name: string, to: Point, along: boolean): Promise<Answer> {
  const frame: CropFrame = await frameFor(f.before, () => ctx.deps.client.request("get_context", { photo_uuid: f.uuid }));
  const [start, from] = [spotAt(f.spot), spotSource(f.spot)];
  if (!start) throw refused(`Lightroom does not say where spot ${f.index} is, so it cannot be moved to a place.`);
  if (along && !from && isGenerated(f.spot)) throw refused(`Spot ${f.index} was made with generative AI and stores no place it copies from; move it without move_source.`);
  if (along && !from) throw refused(`Spot ${f.index} stores no place it copies from; move it without move_source.`);
  const goal = toPhoto(frame, to);
  if (!inPhoto(goal)) throw refused("That place lies outside the photo.");
  const sourceGoal = along && from ? { x: from.x + goal.x - start.x, y: from.y + goal.y - start.y } : null;
  if (sourceGoal && !inPhoto(sourceGoal)) throw refused("The place it copies from would then lie outside the photo; move it without move_source, or less far.");
  const m: Moving = { ctx, f, name, spot: f.spot, last: null };
  const source: Part = { source: true, read: spotSource, called: `the source of spot ${f.index}` };
  const missedSource = sourceGoal && (await bring(m, source, sourceGoal));
  const brought = spotSource(m.spot);
  const missed = missedSource ?? (await bring(m, { source: false, read: spotAt, called: `spot ${f.index}` }, goal));
  const r = m.last;
  if (!r) throw new ToolError("INTERNAL_ERROR", "No move was made.", false);
  if (r.stays) return leftAsIs(r);
  const [at, now] = [spotAt(m.spot)!, spotSource(m.spot)];
  const strayed = sourceGoal && (!now || !brought || spotDistance(now, brought) > STAYED) ? `the source of spot ${f.index} at its new place` : null;
  const alone = r.spots !== undefined && othersKept(f.listed, r.spots, f.index);
  const out = await judged(ctx, f.before, { ...r, status: r.status === "unchanged" ? "applied" : r.status }, missed ?? strayed ?? (alone ? null : `the move of spot ${f.index} alone`));
  // Said for a move that did not work too: where both went tells what Lightroom does with them.
  const went = { from: place(toView(frame, start)), to: place(toView(frame, at)) };
  const sourceWent = from && now ? { from: place(toView(frame, from)), to: place(toView(frame, now)) } : null;
  if (out.status !== "applied") return { ...out, tried: { spot: went, source: sourceWent } };
  return { ...out, moved: went, ...(sourceWent ? { source: sourceWent } : {}) };
}

async function setType(ctx: ToolContext, f: Found, name: string, type: SpotType, generate: boolean): Promise<Answer> {
  const sdk = SPOT_TYPES[type];
  const holds = (s: SdkSettings | undefined): boolean => s?.["SpotType"] === sdk && isGenerated(s) === generate;
  if (holds(f.spot)) return { ...asItWas(f.uuid, f.before), spots: spotsOf(f.listed) };
  const r = await act(ctx, f, f.spot, name, { call: "type", type: sdk, gen_ai: generate, ...(type === "remove" ? { seconds: GENERATE_SECONDS } : {}) }, undefined);
  const took = holds(r.spots?.[f.index - 1]) && othersKept(f.listed, r.spots ?? [], f.index) && storedSpots(r.read_back).some((s) => holds(s as SdkSettings));
  return judged(ctx, f.before, r, took ? null : `spot ${f.index} as ${type}${generate ? " with generative AI (it needs the internet, and generative AI allowed in Lightroom's Preferences)" : ""}`);
}

async function refresh(ctx: ToolContext, f: Found, name: string): Promise<Answer> {
  if (!isGenerated(f.spot)) throw refused(`Spot ${f.index} was not made with generative AI, so it has no results to make anew.`);
  const r = await act(ctx, f, f.spot, name, { call: "refresh", seconds: GENERATE_SECONDS }, undefined);
  const now = r.spots?.[f.index - 1];
  const took = now !== undefined && spotPrint(now) !== spotPrint(f.spot) && othersKept(f.listed, r.spots ?? [], f.index);
  return judged(ctx, f.before, r, took ? null : `new results for spot ${f.index} (it needs the internet, and generative AI allowed in Lightroom's Preferences)`);
}

/**
 * On a spot made with generative AI, Lightroom 16.1 took no move, clone or heal once and took all three another time; what
 * decides is not known [handle: docs\reports\phase11\SPOTS-372.md "Run 4", "Run 6"]. So it is tried, and a refusal gets no rule.
 */
const MAYBE_GENERATED = "This spot was made with generative AI, which may be why: Lightroom took such a change on one spot of that kind and not on another";
/** Clone, heal and an ordinary remove each took the generated content away (same report, "Run 6"). That the snapshot brings it back was not looked at. */
const CONTENT_LOST = "the generated content of this spot is gone; whether the snapshot brings it back has not been checked, so tell the user";
const explained = (f: Found, a: Answer): Answer => (a.status === "not_taken" && isGenerated(f.spot) ? { ...a, reason: `${a.reason ?? "Lightroom did not take it"}. ${MAYBE_GENERATED}` } : a);

const PREFIX = { set_opacity: "pre-spot-opacity", delete: "pre-spot-delete", move: "pre-spot-move", set_type: "pre-spot-type", refresh: "pre-spot-refresh" } as const;

/** What an action lacks, told before Lightroom is asked. */
function lacks(args: SpotsArgs): string | null {
  if (args.action === "delete" && args.confirm !== true) return "delete needs confirm: true, after the user agreed to remove this spot.";
  if (args.action === "set_opacity" && args.opacity === undefined) return "set_opacity needs opacity, 0-1.";
  if (args.action === "move" && !args.to) return "move needs to, a place on the preview.";
  if (args.action === "set_type" && !args.type) return "set_type needs type.";
  if (args.generative_ai && (args.action !== "set_type" || args.type !== "remove")) return "generative_ai goes only with set_type and type remove.";
  return null;
}

export function spots(ctx: ToolContext, args: SpotsArgs): Promise<ToolOutput> {
  const { uuid, action } = args;
  if (action === "list") {
    return run(ctx, "lr_spots", args, async () => {
      const sessions = sessionTools(ctx);
      await ctx.deps.ensureBridge();
      return sessions.whenIdle("lr_spots", () => withHeldView(ctx, async () => {
        const r = await ctx.deps.client.request("list_spots", { photo_uuid: uuid }, timeout);
        return { json: { uuid: r.uuid, count: r.spots.length, spots: spotsOf(r.spots) }, log: { count: r.spots.length } };
      }));
    });
  }
  return developTool(ctx, "lr_spots", args, [uuid], PREFIX[action], realBudget(), async (_uuid, before, name) => {
    supported(ctx, before);
    const why = lacks(args);
    if (why) throw refused(why);
    const f = await findSpot(ctx, before, args, action);
    if (action === "move") return explained(f, await move(ctx, f, name, args.to!, args.move_source === true));
    if (action === "set_type") {
      const out = explained(f, await setType(ctx, f, name, args.type!, args.generative_ai === true));
      return out.status === "applied" && isGenerated(f.spot) ? { ...out, content_lost: CONTENT_LOST } : out;
    }
    if (action === "refresh") return refresh(ctx, f, name);
    return fade(ctx, f, name, action === "delete" ? undefined : args.opacity);
  });
}
