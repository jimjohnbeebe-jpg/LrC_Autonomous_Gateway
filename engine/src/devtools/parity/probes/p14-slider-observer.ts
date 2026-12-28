// P14 (issue #379): how often Lightroom calls the adjustment observer during one drag, whether it calls it for a write of
// ours, and whether the drag stays smooth.

import type { ParityCheck } from "../check.js";
import { openInDevelop, RAW, spike } from "../lab.js";

export const check: ParityCheck = {
  title: "how often the slider observer is called",
  issues: [379],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    const uuid = photo!.uuid;
    const watched = async (name: string, act: () => Promise<unknown>): Promise<void> => {
      await spike(kit, "observe", { photo_uuid: uuid, act: "start" });
      await new Promise((r) => setTimeout(r, 1000));
      await act();
      await new Promise((r) => setTimeout(r, 1000));
      const { count, times_ms } = await spike(kit, "observe", { photo_uuid: uuid, act: "stop" });
      const at = Array.isArray(times_ms) ? (times_ms as number[]) : [];
      const gaps = at.slice(1).map((t, i) => t - (at[i] as number)).sort((x, y) => x - y);
      kit.finding(name, { count, over_ms: at.length > 1 ? (at.at(-1) as number) - (at[0] as number) : 0, median_gap_ms: gaps[Math.floor(gaps.length / 2)] ?? null });
    };
    await openInDevelop(kit, uuid);
    await kit.step("nothing, then a write of ours", async () => {
      await watched("nothing touched", () => Promise.resolve());
      await watched("one write of ours", () => kit.lab.apply(uuid, { Exposure2012: 0.5 }));
      return { checks: {}, detail: null };
    });
    await watched("one drag", () => kit.ask("In Develop, drag the Exposure slider slowly left and right once, for about three seconds, and let go. Did it move smoothly?"));
  },
};
