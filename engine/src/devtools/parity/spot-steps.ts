// The steps on a photo's first spot that parity\auto\spots.ts and parity\session\spot-variations.ts share (issue #372).

import type { Json } from "../library-check.js";
import type { Kit } from "./check.js";

type Place = { x: number; y: number };
const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;
const near = (a: Place | undefined, b: Place, by: number): boolean => a !== undefined && Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;

/**
 * A spot made with generative AI: Lightroom 16.1 takes no move, clone or heal on it, and the answer has to say why; then
 * "remove" is taken, and what the spot takes after that is recorded [handle: docs\reports\phase11\SPOTS-372.md "Run 4"].
 */
export async function generativeSteps(kit: Kit, uuid: string): Promise<void> {
  const spot = async (): Promise<Json | undefined> => ((await kit.call("lr_spots", { uuid, action: "list" }))["spots"] as Json[] | undefined)?.[0];
  const change = async (args: Json): Promise<Json> => first(await kit.call("lr_spots", { uuid, index: 1, id: (await spot())?.["id"], ...args }));
  const asked = [["move", { action: "move", to: { x: 0.35, y: 0.3 } }], ["clone", { action: "set_type", type: "clone" }], ["heal", { action: "set_type", type: "heal" }]] as const;
  for (const [name, args] of asked) {
    await kit.step(`generative AI, ${name}: not taken, with the reason`, async () => {
      const answer = await change(args);
      return { checks: { "not taken": answer["status"] === "not_taken", "it says why": /made with generative AI/.test(String(answer["reason"])), "put back": answer["put_back"] === true, "still generative": (await spot())?.["fill"] === "firefly" }, detail: answer };
    });
  }
  await kit.step("generative AI, moved with its source: refused, with the reason", async () => {
    const answer = await kit.call("lr_spots", { uuid, index: 1, id: (await spot())?.["id"], action: "move", to: { x: 0.35, y: 0.3 }, move_source: true });
    return { checks: { "it says why": /made with generative AI/.test(JSON.stringify(answer)), "still generative": (await spot())?.["fill"] === "firefly" }, detail: answer };
  });
  await kit.step("generative AI, type remove: taken, and the generated content is gone", async () => {
    const answer = await change({ action: "set_type", type: "remove" });
    const now = await spot();
    return { checks: { applied: answer["status"] === "applied", "no longer generative": now !== undefined && now["fill"] !== "firefly" }, detail: { answer, now } };
  });
  for (const [name, args] of asked) {
    await kit.step(`after remove, ${name}: recorded`, async () => {
      const answer = await change(args);
      kit.finding(`after remove, ${name}`, { status: answer["status"], reason: answer["reason"], type: (await spot())?.["type"] });
      return { checks: { "it was answered": ["applied", "unchanged", "not_taken"].includes(String(answer["status"])) }, detail: answer };
    });
  }
}

export async function spotSteps(kit: Kit, uuid: string): Promise<void> {
  const list = async (): Promise<Json[]> => ((await kit.call("lr_spots", { uuid, action: "list" }))["spots"] as Json[] | undefined) ?? [];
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
