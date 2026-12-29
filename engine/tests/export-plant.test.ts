// The photos that Jim's part of the export check makes brighter by itself (devtools\parity\export-plant.ts, GitHub issue #401).

import { describe, expect, it } from "vitest";
import { plant, putBack, type Planted } from "../src/devtools/parity/export-plant.js";
import type { Kit } from "../src/devtools/parity/check.js";

type Row = Record<string, unknown>;
/** A kit whose photos have an Exposure each, in scenes of these sizes; `refuses` a write of this photo. */
function kitWith(sizes: number[], refuses = "") {
  const scenes = sizes.map((n, s) => Array.from({ length: n }, (_, i) => `S${s + 1}-${i}`));
  const exposure = new Map<string, number>(scenes.flat().map((u) => [u, -0.33]));
  const steps: Row[] = [];
  const kit = {
    map: { sdkKey: () => "Exposure2012", fromSdk: (s: Row) => ({ settings: { exposure: s["Exposure2012"] } }) },
    lab: { settings: async (uuid: string) => {
      if (!exposure.has(uuid)) throw new Error("no such photo");
      return { Exposure2012: exposure.get(uuid) };
    } },
    call: async (tool: string, a: Row): Promise<Row> => {
      if (tool === "lr_segment_scenes") return a["show"] === undefined ? { scenes: scenes.length } : { shown: { list: scenes[(a["show"] as number) - 1]!.map((uuid) => ({ uuid, filename: uuid })) } };
      const [uuid] = a["uuids"] as [string];
      if (uuid === refuses) return { code: "PHOTO_LOCKED", message: "locked" };
      if (exposure.has(uuid)) exposure.set(uuid, (a["settings"] as { Exposure2012: number }).Exposure2012);
      return {};
    },
    finding: () => undefined,
    step: async (_: string, fn: () => Promise<{ checks: Row }>) => void steps.push((await fn()).checks),
  } as unknown as Kit;
  const moved = (): string[] => [...exposure].filter(([, v]) => v !== -0.33).map(([u]) => u);
  return { kit, moved, steps, exposure };
}

describe("the photos made brighter for the check", () => {
  it("are three, spread over the scenes, and go back to what they were", async () => {
    const { kit, moved, steps } = kitWith([4, 17, 16, 7]);
    const planted: Planted[] = [];
    await plant(kit, "x", planted);
    expect(planted.map((p) => p.uuid)).toEqual(["S2-8", "S3-8", "S4-3"]);
    expect(moved()).toEqual(["S2-8", "S3-8", "S4-3"]);
    await putBack(kit, planted);
    expect([moved(), steps]).toEqual([[], [{ "all of them": true }]]);
  });
  it("go back though one of them has left the catalog (Greptile, PR #472)", async () => {
    const { kit, moved, steps, exposure } = kitWith([17, 16, 7]);
    const planted: Planted[] = [];
    await plant(kit, "x", planted);
    exposure.delete(planted[0]!.uuid);
    await putBack(kit, planted);
    expect([moved(), steps]).toEqual([[], [{ "all of them": false }]]);
  });
  it("are others when one is locked, and further apart in one scene", async () => {
    const { kit, moved } = kitWith([30], "S1-15");
    const planted: Planted[] = [];
    await plant(kit, "x", planted);
    expect(moved()).toEqual(["S1-7", "S1-22"]);
    expect(planted).toHaveLength(2);
    await expect(plant(kitWith([3, 5]).kit, "x", [])).rejects.toThrow("at least 6 photos");
  });
});
