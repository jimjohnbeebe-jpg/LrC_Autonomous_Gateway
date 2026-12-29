// Issue #372: a spot moved with and without its source, and its type changed. No tool can paint a spot, so this check writes
// one Lightroom itself stored earlier (docs\reports\phase11\DEVELOP-309\run3) into a photo of its own; when Lightroom does
// not take it, the check is skipped and parity:session, where Jim paints one, covers the same. It never asks for
// generative AI.

import { readFileSync } from "node:fs";
import path from "node:path";
import { storedSpots } from "../../../params/index.js";
import type { Json } from "../../library-check.js";
import { Skip, type ParityCheck } from "../check.js";
import { spotSteps } from "../spot-steps.js";

const RECORDED = path.join(import.meta.dirname, "../../../../../docs/reports/phase11/DEVELOP-309/run3/check-d356b32.json");

export const check: ParityCheck = {
  title: "a Remove spot moved, and changed to Clone, Heal and Remove",
  issues: [372],
  run: async (kit) => {
    const uuid = (await kit.photos(["20260907-_OZ80093.NEF"]))[0]!.uuid;
    const run = JSON.parse(readFileSync(RECORDED, "utf8")) as { steps: Array<{ detail?: { seen?: { stored?: Json } } }> };
    const stored = run.steps.map((s) => s.detail?.seen?.stored).find((s) => s && storedSpots(s).length > 0)!;
    const written = Object.fromEntries(Object.entries(stored).filter(([, v]) => Array.isArray(v) && v.length > 0));
    const answer = await kit.client.request("apply_settings", { photo_uuid: uuid, settings: written, history_name: "AVG parity spots" }, { timeoutMs: 90_000 });
    if (storedSpots(answer.read_back).length === 0) throw new Skip("Lightroom does not take a spot written as a setting; parity:session has the same steps on one Jim paints");
    await spotSteps(kit, uuid);
  },
};
