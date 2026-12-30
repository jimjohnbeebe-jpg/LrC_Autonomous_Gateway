// Issue #373, Jim's look: strangers removed on a photo of Jim's, and the picture that proves what was altered. The
// photo is a copy; it is the first one in session-photos whose name holds "people" or "strangers".

import { spawn } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { removePeople } from "../../../mcp/tools-people.js";
import type { Json } from "../../library-check.js";
import { stillWorks, worksOn } from "../auto/people.js";
import { RestartNeeded, Skip, type ParityCheck } from "../check.js";

const FOLDER = "D:\\LrC-AVG-Checks-16\\session-photos";
const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;

export const check: ParityCheck = {
  title: "distracting people found, removed, and the proof",
  issues: [373],
  asks: true,
  run: async (kit) => {
    const own = existsSync(FOLDER) ? readdirSync(FOLDER).find((f) => /people|stranger/i.test(f)) : undefined;
    if (!own) throw new Skip(`no photo with "people" or "strangers" in its name in ${FOLDER}`);
    const uuid = (await kit.photos([path.join(FOLDER, own)]))[0]!.uuid;
    await stillWorks(kit, uuid, "a render before anything");
    let shown = false;
    let recovered = false;
    await kit.step("remove", async () => {
      const { json, image } = await kit.tools.call(removePeople, { uuid, confirm: true, protect: [] });
      const answer = first(json);
      recovered = answer["restart_lightroom"] === undefined && typeof answer["status"] === "string";
      if (image) {
        shown = true;
        const file = path.join(kit.out, "people-proof.jpg");
        writeFileSync(file, image);
        if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      }
      return { checks: { applied: answer["status"] === "applied", "the proof came back": (answer["proof"] as Json | undefined)?.["shown"] === true }, detail: json };
    });
    // Asked first, so that what Jim saw is kept whatever Lightroom does next.
    if (shown) await kit.ask("A picture opened. Are the strangers gone in its right or lower half, and does the red cover only the places where they were?");
    if (!recovered) throw new RestartNeeded("the removal did not end cleanly: restart Lightroom before anything else is run");
    await worksOn(kit, uuid);
  },
};
