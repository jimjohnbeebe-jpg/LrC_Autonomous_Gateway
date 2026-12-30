// The steps on a photo's first spot that parity\auto\spots.ts and parity\session\spot-variations.ts share (issue #372).

import { readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { storedSpots, type SdkSettings } from "../../params/index.js";
import type { Json } from "../library-check.js";
import { Skip, type Kit, type Seen } from "./check.js";

type Place = { x: number; y: number };
const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;
const near = (a: Place | undefined, b: Place, by: number): boolean => a !== undefined && Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;

const listed = async (kit: Kit, uuid: string): Promise<Json[]> => ((await kit.call("lr_spots", { uuid, action: "list" }))["spots"] as Json[] | undefined) ?? [];
/** How long between two readings, and how many at most. */
const SETTLE = { ms: 2000, times: 15 };
type Settle = { ms: number; times: number };

/**
 * The first spot, once two readings in a row are the same: right after a write Lightroom 16.1 listed one at another place than a
 * moment later, and the next call on it was refused [handle: docs\reports\phase11\SPOTS-372.md "Run 5"].
 */
async function settled(kit: Kit, uuid: string, { ms, times }: Settle): Promise<Json | undefined> {
  let last = await listed(kit, uuid);
  for (let i = 1; i < times; i++) {
    await new Promise((done) => setTimeout(done, ms));
    const now = await listed(kit, uuid);
    if (isDeepStrictEqual(now, last)) return now[0];
    last = now;
  }
  throw new Error(`the spots still changed after ${(ms * times) / 1000} s`);
}

const RECORDED = path.join(import.meta.dirname, "../../../../docs/reports/phase8/S10/census/s10__DSC0103.NEF__C3006593.json");

/**
 * One spot that Lightroom makes here with generative AI, in place of all others on the photo. No tool paints a spot, so a recorded one gives
 * the place: written as a setting it is an ordinary spot, is made a Clone spot, and is then asked for as "remove" with
 * generative AI. That uses Adobe's server. Throws Skip when Lightroom does not make it.
 */
export async function generateSpot(kit: Kit, uuid: string, settle: Settle = SETTLE): Promise<void> {
  const spot = ((JSON.parse(readFileSync(RECORDED, "utf8")) as { settings: SdkSettings }).settings["RetouchAreas"] as unknown[])[0];
  const answer = await kit.client.request("apply_settings", { photo_uuid: uuid, settings: { RetouchAreas: [spot] }, history_name: "AVG parity spot to generate" }, { timeoutMs: 90_000 });
  if (storedSpots(answer.read_back).length !== 1) throw new Skip("Lightroom did not take a spot written as a setting");
  for (const args of [{ type: "clone" }, { type: "remove", generative_ai: true }]) {
    const id = (await settled(kit, uuid, settle))?.["id"];
    const made = await kit.call("lr_spots", { uuid, index: 1, id, action: "set_type", ...args });
    if (first(made)["status"] !== "applied") throw new Skip(`Lightroom did not make the spot ${args.type}${args.generative_ai ? " with generative AI" : ""}: ${JSON.stringify(made).slice(0, 600)}`);
  }
  if ((await settled(kit, uuid, settle))?.["fill"] !== "firefly") throw new Skip("the spot is not listed as generative");
}

/** Whether an answer and the spot Lightroom then has agree: applied and so, or not taken, with why, and as it was. */
function agrees(answer: Json, before: Json, now: Json | undefined, type: string | null): Record<string, boolean> {
  const generative = now?.["fill"] === "firefly";
  if (answer["status"] === "not_taken") return { "it says what may be why": /made with generative AI/.test(String(answer["reason"])), "put back": answer["put_back"] === true, "still generative": generative };
  const applied = { "applied, or not taken": answer["status"] === "applied" };
  if (type) return { ...applied, "listed as that": now?.["type"] === type, "generative no more": !generative, "it says the content is gone": typeof answer["content_lost"] === "string" };
  return { ...applied, "it is at the place asked for": near((answer["moved"] as { to: Place } | undefined)?.to, TO, 0.01), "listed at another place": now !== undefined && !isDeepStrictEqual(now["at"], before["at"]), "still generative": generative };
}

const TO: Place = { x: 0.35, y: 0.3 };
/**
 * A spot made with generative AI. Lightroom 16.1 took no move, clone or heal on one and all three on another [handle:
 * docs\reports\phase11\SPOTS-372.md "Run 4", "Run 6"], so what it does is recorded, and a step fails only when the answer and
 * the spot disagree. `fresh` makes the spot anew before each try, so that none is made on one that was changed or put back;
 * without it, what comes after the generated content is gone is recorded as not tried.
 */
export async function generativeSteps(kit: Kit, uuid: string, fresh: (() => Promise<void>) | null = null, settle: Settle = SETTLE): Promise<void> {
  const spot = () => settled(kit, uuid, settle);
  const change = async (args: Json): Promise<Json> => kit.call("lr_spots", { uuid, index: 1, id: (await spot())?.["id"], ...args });
  const asked = [["move", null, { action: "move", to: TO }], ["clone", "clone", { action: "set_type", type: "clone" }], ["heal", "heal", { action: "set_type", type: "heal" }]] as const;
  /** One try on the generative spot, or a note that it is none any more. */
  const tryOn = async (name: string, step: string, fn: (before: Json) => Promise<Seen>): Promise<void> => {
    if (!fresh && (await spot())?.["fill"] !== "firefly") return kit.finding(`generative, ${name}`, "not tried: the spot is no longer generative");
    await kit.step(`generative AI, ${step}`, async () => {
      await fresh?.();
      const before = (await spot()) ?? {};
      const seen = await fn(before);
      return { ...seen, checks: { "generative before": before["fill"] === "firefly", ...seen.checks } };
    });
  };
  for (const [name, type, args] of asked) {
    await tryOn(name, `${name}: recorded, and the answer is as the spot then is`, async (before) => {
      const answer = first(await change(args));
      const after = await spot();
      kit.finding(`generative, ${name}`, { status: answer["status"], reason: answer["reason"], fill_before: before["fill"], fill_after: after?.["fill"] });
      return { checks: agrees(answer, before, after, type), detail: { before, answer, after } };
    });
  }
  await tryOn("move with source", "moved with its source: refused, with the reason", async () => {
    const answer = await change({ action: "move", to: TO, move_source: true });
    return { checks: { "not applied": first(answer)["status"] !== "applied", "it says why": /made with generative AI/.test(JSON.stringify(answer)), "still generative": (await spot())?.["fill"] === "firefly" }, detail: answer };
  });
  await tryOn("remove", "type remove: taken, and the generated content is gone", async () => {
    const answer = first(await change({ action: "set_type", type: "remove" }));
    const now = await spot();
    return { checks: { applied: answer["status"] === "applied", "no longer generative": now !== undefined && now["fill"] !== "firefly", "it says the content is gone": typeof answer["content_lost"] === "string" }, detail: { answer, now } };
  });
  for (const [name, , args] of asked) {
    await kit.step(`after remove, ${name}: recorded`, async () => {
      const answer = first(await change(args));
      kit.finding(`after remove, ${name}`, { status: answer["status"], reason: answer["reason"], type: (await spot())?.["type"] });
      return { checks: { "it was answered": ["applied", "unchanged", "not_taken"].includes(String(answer["status"])) }, detail: answer };
    });
  }
}

export async function spotSteps(kit: Kit, uuid: string): Promise<void> {
  const list = () => listed(kit, uuid);
  const change = async (args: Json): Promise<Json> => first(await kit.call("lr_spots", { uuid, index: 1, id: (await list())[0]?.["id"], ...args }));
  for (const [name, to, move_source] of [["the spot alone", { x: 0.35, y: 0.3 }, false], ["the spot and its source", { x: 0.6, y: 0.55 }, true]] as const) {
    await kit.step(`moved: ${name}`, async () => {
      const answer = await change({ action: "move", to, move_source });
      const moved = answer["moved"] as { from: Place; to: Place } | undefined;
      const source = answer["source"] as { from: Place; to: Place } | undefined;
      const by = moved ? { x: moved.to.x - moved.from.x, y: moved.to.y - moved.from.y } : { x: 0, y: 0 };
      const went = source ? { x: source.to.x - source.from.x, y: source.to.y - source.from.y } : undefined;
      if (!move_source) kit.finding("where the source went when it should stay", went ?? "not stored");
      return { checks: { applied: answer["status"] === "applied", "it is at the place asked for": near(moved?.to, to, 0.01), ...(move_source && went ? { "the source went as far": near(went, by, 0.01) } : {}) }, detail: answer };
    });
  }
  for (const [type, stored] of [["clone", "clone"], ["heal", "heal"], ["remove", "heal_patchmatch"]] as const) {
    await kit.step(`type ${type}`, async () => {
      const answer = await change({ action: "set_type", type });
      const spot = (await list())[0];
      return { checks: { "applied, or so already": ["applied", "unchanged"].includes(String(answer["status"])), "listed as that": spot?.["type"] === stored, "made without generative AI": spot?.["fill"] !== "firefly" }, detail: { answer, spot } };
    });
  }
}
