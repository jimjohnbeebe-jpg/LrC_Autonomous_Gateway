// Issue #361, Jim's look: near, middle and far depth ranges on a photo that carries a depth map, one at a time.

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Json } from "../../library-check.js";
import { Skip, type ParityCheck } from "../check.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";
const RANGES = { near: [0, 0, 0.25, 0.35], middle: [0.25, 0.35, 0.6, 0.7], far: [0.6, 0.7, 1, 1] } as const;

export const check: ParityCheck = {
  title: "near, middle and far masks on a photo with depth",
  issues: [361],
  asks: true,
  run: async (kit) => {
    const own = existsSync(FOLDER) ? readdirSync(FOLDER).find((f) => /\.(heic|heif)$/i.test(f) || /depth|portrait/i.test(f)) : undefined;
    if (!own) throw new Skip(`no photo with depth in ${FOLDER} (an iPhone Portrait HEIC, or a name with "depth" or "portrait")`);
    const uuid = (await kit.photos([path.join(FOLDER, own)]))[0]!.uuid;
    for (const [name, depth_range] of Object.entries(RANGES)) {
      let made = false;
      await kit.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
      const { session_id } = await kit.call("lr_begin_session", { max_passes: 1, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
      await kit.step(`a ${name} mask`, async () => {
        const answer: Json = await kit.call("lr_create_mask", { session_id, rationale: "parity:session", return_image: "none", kind: "depth_range", name: `AVG ${name}`, geometry: { depth_range: [...depth_range] }, sliders: { "local.exposure": 1.5 } });
        made = answer["mask"] !== undefined;
        kit.finding(name, { file: own, made, code: answer["code"], history: answer["history_names"] });
        return { checks: { "made, or refused for want of a depth map": made || answer["code"] === "DEPTH_MAP_MISSING" }, detail: answer };
      });
      if (made) await kit.ask(`In Lightroom the ${name} part of the photo is now brighter. Does it look like the ${name} part, by distance?`);
      await kit.call("lr_end_session", { session_id, outcome: "revert" });
      if (!made) return;
    }
  },
};
