// The user's part of the photo locks (issue #403): only a person can unlock a photo, in Lightroom's Metadata panel. It works
// on the locked copy that parity\auto\locks-403.ts left, and removes that copy at the end.

import os from "node:os";
import path from "node:path";
import { afterSteps, lastCopy, undoSteps } from "../../locks-check.js";
import { Skip, type ParityCheck } from "../check.js";

const LAST = path.join(os.tmpdir(), "LrC-AVG", "locks-check", "last.json");

export const check: ParityCheck = {
  title: "photo locks in the Metadata panel",
  issues: [403],
  asks: true,
  run: async (kit) => {
    const uuid = lastCopy(LAST);
    if (uuid === null) throw new Skip("no locked copy is known: npm run parity:auto makes it");
    // Through Develop: the copy can be outside the source Library shows, where a plain select_photo selects nothing.
    await kit.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const answer = async (name: string, question: string): Promise<void> => {
      const said = await kit.ask(question);
      await kit.step(name, async () => ({ checks: { yes: /^y/i.test(said) }, detail: said }));
    };
    kit.say('Press G for the Library: the copy named "AVG lock check" is selected. In the Metadata panel, open the menu at the top left and choose LrC-AVG.');
    await answer("the panel shows the lock", "Does AI edits read Locked?");
    kit.say("Set AI edits to Allowed, then to Locked again. Touch nothing else in Lightroom.");
    await answer("the user can lock", "Does AI edits read Locked again?");
    await undoSteps(kit, uuid, kit.step);
    kit.say("Select that copy and two other photos. Set AI edits to Locked for the three, then to Allowed.");
    await answer("several photos at once", "Did all three take both changes, and do they read Allowed now?");
    await afterSteps(kit, uuid, kit.step);
  },
};
