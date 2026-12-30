// What Jim's second session left open on spots and on removing people, without Jim (docs\reports\phase11\SPOTS-372.md "Run 4",
// PEOPLE-373.md "Run 7"): a white balance that Lightroom only writes out is not listed as changed, and a spot made with
// generative AI is refused with the reason. The spot is one Lightroom stored on another photo, written into this one, so
// nothing is generated and no server is asked; whether Lightroom takes such a spot as its own is recorded.

import { readFileSync } from "node:fs";
import path from "node:path";
import { isGenerated, storedSpots, type SdkSettings } from "../../../params/index.js";
import type { Json } from "../../library-check.js";
import type { Kit, ParityCheck } from "../check.js";
import { RAW } from "../lab.js";
import { generativeSteps } from "../spot-steps.js";

const RECORDED = path.join(import.meta.dirname, "../../../../../docs/reports/phase8/S10/census/s10__DSC0103.NEF__C3006593.json");

async function whiteBalance(kit: Kit): Promise<void> {
  const uuid = (await kit.photos([RAW]))[0]!.uuid;
  await kit.step("a new raw opened in Develop: its white balance is not listed as changed", async () => {
    const read = async (): Promise<Json> => {
      const s = await kit.lab.settings(uuid);
      const { temperature = null, tint = null } = kit.map.fromSdk(s).settings;
      return { mode: s["WhiteBalance"], temperature, tint };
    };
    const before = await read();
    const answer = ((await kit.call("lr_apply_auto", { uuids: [uuid], tone: true }))["photos"] as Json[] | undefined)?.[0] ?? {};
    const after = await read();
    kit.finding("white balance before and after Develop opened the photo", { before, after });
    const changed = Object.keys((answer["changed"] as Json | undefined) ?? {});
    return {
      checks: { "the tones were changed": changed.length > 0, "the mode is as it was": before["mode"] === after["mode"], "temperature and tint are not listed": !changed.includes("temperature") && !changed.includes("tint") },
      detail: { before, after, answer },
    };
  });
}

async function generative(kit: Kit): Promise<void> {
  const uuid = (await kit.photos([RAW]))[0]!.uuid;
  const spot = storedSpots({ RetouchAreas: (JSON.parse(readFileSync(RECORDED, "utf8")) as { settings: SdkSettings }).settings["RetouchAreas"] })[0];
  const answer = await kit.client.request("apply_settings", { photo_uuid: uuid, settings: { RetouchAreas: [spot] }, history_name: "AVG parity generative spot" }, { timeoutMs: 90_000 });
  const taken = storedSpots(answer.read_back).some(isGenerated);
  kit.finding("a recorded generative spot written as a setting", taken ? "taken" : "not taken: the steps on it wait for parity:session, spot-variations");
  if (taken) await generativeSteps(kit, uuid);
}

export const check: ParityCheck = {
  title: "a white balance only written out is no change, and a generative spot is refused with the reason",
  issues: [372, 373],
  run: async (kit) => {
    await whiteBalance(kit);
    await generative(kit);
  },
};
