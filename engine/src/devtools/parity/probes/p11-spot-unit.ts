// P11 (issue #372): how far one unit of moveSelectedSpot is. Jim paints one Heal spot; the script moves it by 1 and by 10
// units each way, and its source, and reads where it is after each.

import type { ParityCheck } from "../check.js";
import { openInDevelop, RAW, spike } from "../lab.js";

export const check: ParityCheck = {
  title: "how far one unit moves a spot",
  issues: [372],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    const uuid = photo!.uuid;
    const spots = async (): Promise<Array<Record<string, unknown>>> => (await kit.client.request("list_spots", { photo_uuid: uuid }, { timeoutMs: 60_000 })).spots as Array<Record<string, unknown>>;
    await openInDevelop(kit, uuid);
    await kit.ask("In Develop, press Q, choose Heal (not Remove), and click once near the middle of the photo to paint one spot. Done?");
    await kit.step("moves", async () => {
      const start = await spots();
      kit.finding("the spot as painted", start);
      const seen: Record<string, unknown> = {};
      const MOVES: Array<[string, Record<string, unknown>]> = [
        ["right 1", { leftOrRight: "right", horizontal: 1 }], ["right 10", { leftOrRight: "right", horizontal: 10 }],
        ["down 1", { upOrDown: "down", vertical: 1 }], ["down 10", { upOrDown: "down", vertical: 10 }],
        ["source right 10", { leftOrRight: "right", horizontal: 10, source: true }],
      ];
      for (const [name, move] of MOVES) {
        const answer = await spike(kit, "spot", { photo_uuid: uuid, index: 1, ...move });
        seen[name] = { error: answer["error"], spots: await spots() };
      }
      kit.finding("after each move", seen);
      return { checks: { "one spot was painted": start.length === 1 }, detail: null };
    });
  },
};
