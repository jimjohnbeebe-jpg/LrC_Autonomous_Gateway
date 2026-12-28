// Issue #373, Jim's look: strangers found and removed on a photo of Jim's, and the picture that proves what was altered. The
// photo is a copy; it is the first one in session-photos whose name holds "people" or "strangers".

import { spawn } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { removePeople } from "../../../mcp/tools-people.js";
import type { Json } from "../../library-check.js";
import { Skip, type ParityCheck } from "../check.js";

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
    await kit.step("find", async () => {
      const answer = await kit.call("lr_remove_people", { uuid, action: "find" });
      return { checks: { "left open": answer["status"] === "look_in_lightroom" }, detail: answer };
    });
    await kit.ask("Look at Lightroom: are the strangers in the background marked?");
    await kit.step("remove", async () => {
      const { json, image } = await kit.tools.call(removePeople, { uuid, action: "remove", confirm: true, protect: [] });
      const answer = first(json);
      if (image) {
        const file = path.join(kit.out, "people-proof.jpg");
        writeFileSync(file, image);
        if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      }
      return { checks: { applied: answer["status"] === "applied", "the proof came back": (answer["proof"] as Json | undefined)?.["shown"] === true }, detail: json };
    });
    await kit.ask("A picture opened. Are the strangers gone in its right or lower half, and does the red cover only the places where they were?");
  },
};
