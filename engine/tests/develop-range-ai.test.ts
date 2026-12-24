// Issue #309: lr_get_develop_range (tools-develop-range.ts) and lr_update_ai_settings (tools-develop.ts
// updateAiSettings, session\ai-photo.ts), against the simulated Lightroom.

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { updateAiSettings } from "../src/mcp/tools-develop.js";
import { getDevelopRange } from "../src/mcp/tools-develop-range.js";
import { rangeParams } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { installDevelop, type DevelopSim } from "./helpers/develop-sim.js";
import { captureTable } from "./helpers/lightroom-sim-masks.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let tools: Tools;
let sim: DevelopSim;
beforeEach(() => {
  sim = installDevelop(plugin, lr);
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
});

const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
type Photo = { uuid: string; status: string; reason?: string; snapshot?: { name: string } };
const photo = (out: ToolOutput): Photo => (out.json["photos"] as Photo[])[0]!;
const MASKS = "MaskGroupBasedCorrections";

describe("rangeParams", () => {
  it("tries the controller's name before the settings key, with the pipeline's own range", () => {
    expect(rangeParams(map, "raw", ["exposure"])).toEqual([{ name: "exposure", candidates: ["Exposure", "Exposure2012"], min: -5, max: 5 }]);
    expect(rangeParams(map, "rendered", ["temperature"])).toEqual([{ name: "temperature", candidates: ["Temperature"], min: -100, max: 100 }]);
    expect(rangeParams(map, "raw").map((p) => p.name)).not.toContain("tone_curve.master");
    expect(() => rangeParams(map, "raw", ["lens.ca_remove"])).toThrow(/not a numeric slider/);
  });
});

describe("lr_get_develop_range", () => {
  it("reports Lightroom's range and value, flags a range that differs, and names an unknown slider", async () => {
    plugin.handlers.set("get_develop_range", (p) => ({
      ok: true,
      payload: {
        uuid: String(p["photo_uuid"]),
        ranges: [
          { name: "exposure", parameter: "Exposure", min: -5, max: 5, value: 0.5 },
          { name: "contrast", parameter: "Contrast", min: -50, max: 50, value: 0 },
          { name: "bw.red", error: "Lightroom has no value for GrayMixerRed on this photo" },
        ],
      },
    }));
    const out = await tools.call((ctx, a: { params: string[] }) => getDevelopRange(ctx, a), { params: ["exposure", "contrast", "bw.red"] });
    expect(out.json["ranges"]).toEqual({ exposure: { min: -5, max: 5, value: 0.5 }, contrast: { min: -50, max: 50, value: 0, ours: [-100, 100] } });
    expect(out.json["differ"]).toEqual(["contrast"]);
    expect(Object.keys(out.json["unknown"] as object)).toEqual(["bw.red"]);
    expect(sent("get_develop_range")[0]).toMatchObject({ photo_uuid: lr.uuid });
  });

  it("is refused while a session is open", async () => {
    await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    await expect(tools.call(getDevelopRange, {}).catch((e) => Promise.reject(toToolError(e)))).rejects.toMatchObject({ code: "SESSION_ALREADY_ACTIVE" });
  });
});

describe("lr_update_ai_settings", () => {
  const sky = () => structuredClone(captureTable[2]!);
  /** The sky entry without its digest, as one Lightroom has yet to compute. */
  const uncomputed = () => {
    const e = sky() as Record<string, Array<Record<string, unknown>>>;
    for (const m of e["CorrectionMasks"]!) delete m["MaskDigest"];
    return e;
  };

  it("leaves a photo without an AI mask alone", async () => {
    const out = await tools.call(updateAiSettings, { uuids: [lr.uuid] });
    expect(photo(out).status).toBe("nothing_to_do");
    expect(sent("create_snapshot")).toEqual([]);
    expect(sent("update_ai_settings")).toEqual([]);
  });

  it("takes a snapshot, then updates and waits for the result", async () => {
    lr.settings[MASKS] = [uncomputed()];
    const out = await tools.call(updateAiSettings, { uuids: [lr.uuid] });
    expect(photo(out)).toMatchObject({ status: "updated", snapshot: { name: expect.stringMatching(/^AVG pre-ai-update /) } });
    expect(sim.snapshots.get(lr.uuid)).toHaveLength(1);
    expect(sent("update_ai_settings")).toHaveLength(1);
  });

  it("answers pending at the time limit and writes nothing more, also when called again", async () => {
    lr.settings[MASKS] = [uncomputed()];
    lr.masks.tableRoute = "late";
    const budget = { now: () => performance.now(), ms: 0 };
    expect(photo(await tools.call((ctx, a: { uuids: string[] }) => updateAiSettings(ctx, a, budget), { uuids: [lr.uuid] })).status).toBe("pending");
    expect(photo(await tools.call(updateAiSettings, { uuids: [lr.uuid] })).status).toBe("pending");
    expect(sent("update_ai_settings")).toHaveLength(1);
  });
});
