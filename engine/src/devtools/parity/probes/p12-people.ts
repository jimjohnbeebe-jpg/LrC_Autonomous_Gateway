// P12 (issue #373): what does people detection tell a script, and can one tell that generative AI is off? On a photo without
// strangers, for what detection leaves behind when it finds nobody; and on Jim's photo with strangers, when it is in the
// session-photos folder (the name holds "people" or "strangers").

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { sleep } from "../../batch-probe-lab.js";
import type { Kit, ParityCheck } from "../check.js";
import { moved, openInDevelop, RAW, spike } from "../lab.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";

async function detect(kit: Kit, uuid: string, name: string, remove: boolean): Promise<void> {
  await kit.step(name, async () => {
    await openInDevelop(kit, uuid);
    const state = async () => ({ settings: await kit.lab.settings(uuid), ai: (await kit.client.request("ai_status", { photo_uuids: [uuid] }, { timeoutMs: 60_000 })).photos[0], spots: (await kit.client.request("list_spots", { photo_uuid: uuid }, { timeoutMs: 60_000 })).spots });
    const act = (a: string) => spike(kit, "people", { photo_uuid: uuid, act: a });
    const before = await state();
    const open = await act("open");
    await sleep(2000);
    const detected = await act("detect");
    await sleep(20_000);
    const found = await state();
    kit.finding(`${name}: detection`, { open, detected, settings_that_moved: moved(before.settings, found.settings), ai_edits: found.ai?.edits, spots: [before.spots.length, found.spots.length] });
    if (remove) {
      const rest = await kit.lab.render(uuid, `${name}-before`);
      const removing = await act("remove");
      const changes: Array<{ s: number; available: unknown; edits: unknown; callback_ms: unknown }> = [];
      for (let s = 0; s < 90; s += 3) {
        await sleep(3000);
        const now = await state();
        const seen = { available: now.ai?.available, edits: now.ai?.edits, callback_ms: (await act("state"))["callback_ms"] };
        if (JSON.stringify(seen) !== JSON.stringify({ ...changes.at(-1), s: undefined })) changes.push({ s: s + 3, ...seen });
        if (seen.callback_ms !== undefined && seen.available !== false) break;
      }
      await kit.lab.render(uuid, `${name}-after`);
      const after = await state();
      kit.finding(`${name}: removal`, { removing, changes, settings_that_moved: Object.keys(moved(found.settings, after.settings)), spots: after.spots.length, rendered: rest.length > 0 });
    }
    await act("manual");
    return { checks: {}, detail: null };
  });
}

export const check: ParityCheck = {
  title: "what people detection reports",
  issues: [373],
  run: async (kit) => {
    const [none] = await kit.photos([RAW]);
    await detect(kit, none!.uuid, "a photo without people", false);
    const own = existsSync(FOLDER) ? readdirSync(FOLDER).find((f) => /people|stranger/i.test(f)) : undefined;
    if (!own) return kit.finding("a photo with people", "not measured: none in session-photos");
    const [some] = await kit.photos([path.join(FOLDER, own)]);
    await detect(kit, some!.uuid, "a photo with people", true);
  },
};
