// `npm run batch:probe`'s steps (engine\src\devtools\batch-probe.ts, issue #347) against a client that refuses
// batch_probe: no question that was not measured may count as measured.

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { runBatchProbe } from "../src/devtools/batch-probe.js";
import type { Deps } from "../src/devtools/batch-probe-lab.js";
import { C, IMAGE, M, MASK_TABLE_KEY, WHAT } from "../src/params/mask-table.js";

/** Lightroom as far as the steps need it: copies, a mask table per photo, sky masks only, and no batch_probe. */
function refusing(): Deps["client"] {
  const tables = new Map<string, unknown[]>();
  let n = 0;
  const computed = (e: Record<string, unknown>) => ({ ...e, [C.masks]: [{ [M.what]: WHAT.image, [IMAGE.digest]: "d" }] });
  const request = async (name: string, p: Record<string, unknown>): Promise<unknown> => {
    const uuid = String(p["photo_uuid"] ?? p["target_uuid"]);
    if (name === "batch_probe") throw new Error("feature_unavailable: everything refused");
    if (name === "copy_photo") return { status: "copied", copy: { uuid: `copy ${(n += 1)}` } };
    if (name === "get_settings") return { settings: { [MASK_TABLE_KEY]: tables.get(uuid) ?? [] } };
    if (name === "apply_settings") {
      const table = (p["settings"] as Record<string, unknown>)[MASK_TABLE_KEY];
      if (Array.isArray(table)) tables.set(uuid, table.map((e) => computed(e as Record<string, unknown>)));
    }
    if (name === "create_ai_mask_dc") {
      if (p["subtype"] !== "sky") return { new_ids: [] };
      const id = `mask ${(n += 1)}`;
      tables.set(uuid, [...(tables.get(uuid) ?? []), computed({ [C.id]: id, [C.name]: "Sky" })]);
      return { new_ids: [id] };
    }
    return {};
  };
  return { request } as unknown as Deps["client"];
}

describe("batch probe: a client that refuses batch_probe", () => {
  it("counts none of questions 2, 1 and 5 as measured", async () => {
    const out = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-batch-test-"));
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 90, g: 90, b: 90 } } }).jpeg().toBuffer();
    const map = { fromSdk: () => ({}), toSdk: (c: object) => c, verifyReadback: () => ["differs"] } as unknown as Deps["map"];
    const previews = { render: async () => ({ jpeg }) } as unknown as Deps["previews"];
    const said: string[] = [];
    try {
      const steps = await runBatchProbe({ client: refusing(), previews, map, out, stamp: "t", say: (l) => said.push(l) }, { uuids: ["a", "b", "c", "d", "e"] }, () => {});
      expect(steps.map((s) => [s.step.split(":")[0], s.ok])).toEqual([["virtual copies", true], ["question 2", false], ["question 1", false], ["question 5", false]]);
      expect(said.filter((l) => l.includes("NOT MEASURED"))).toHaveLength(3);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
