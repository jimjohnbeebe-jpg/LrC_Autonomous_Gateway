// Jim's part of the scenes (issue #401): only the photographer can say whether a real shoot is cut where they would cut it.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { TOOL_DEFS } from "../../../mcp/index.js";
import type { ParityCheck } from "../check.js";

export const check: ParityCheck = {
  title: "a real shoot split into scenes",
  issues: [401],
  asks: true,
  run: async (kit) => {
    const def = TOOL_DEFS.find((d) => d.name === "lr_segment_scenes")!;
    kit.say("In Library, open a folder or collection with one shoot, the more photos the better, and select all its photos (Ctrl+A).");
    await kit.ask("Are they selected?");
    let out = await def.run(kit.tools, {});
    while (out.json["complete"] === false) {
      kit.say(String(out.json["next"]).split(". ")[0] ?? "");
      out = await def.run(kit.tools, { scene_id: out.json["scene_id"] });
    }
    for (let page = 1; page <= Number(out.json["pages"]); page++) {
      const { image } = page === 1 ? out : await def.run(kit.tools, { scene_id: out.json["scene_id"], page });
      if (!image) continue;
      const file = path.join(kit.out, `sheet-${page}.jpg`);
      writeFileSync(file, image);
      if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore" }).unref();
    }
    kit.finding("scenes", out.json);
    kit.say(`The sheet is open in your picture viewer: ${String(out.json["scenes"])} scenes, a row each. KEY marks the photo to edit first.`);
    for (const [name, question] of [
      ["the cuts", "Is the shoot split where you would split it?"],
      ["the key photos", "Is each KEY photo a good one to edit first?"],
    ] as const) {
      const said = await kit.ask(question);
      await kit.step(name, async () => ({ checks: { yes: /^y/i.test(said) }, detail: said }));
    }
  },
};
