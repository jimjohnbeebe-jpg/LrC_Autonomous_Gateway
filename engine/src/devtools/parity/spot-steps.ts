// The steps on a photo's first spot that parity\auto\spots.ts and parity\session\spot-variations.ts share (issue #372).

import type { Json } from "../library-check.js";
import type { Kit } from "./check.js";

type Place = { x: number; y: number };
const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;
const near = (a: Place | undefined, b: Place, by: number): boolean => a !== undefined && Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;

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
