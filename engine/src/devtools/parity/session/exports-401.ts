// Jim's part of the check of exported files (issue #401): only the photographer can say whether the files it names are the ones to correct.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { TOOL_DEFS } from "../../../mcp/index.js";
import type { Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";
import { exportAll, toTheEnd } from "../export-all.js";
import { plant, putBack, type Planted } from "../export-plant.js";

const MOST = 200;

export const check: ParityCheck = {
  title: "the exported files of a real shoot, checked",
  issues: [401],
  asks: true,
  run: async (kit) => {
    kit.say(`In Library, select 30 to ${MOST} edited photos of one shoot, in several kinds of light. They are exported as small JPEGs into the check's own folder; three of the photos are made 1 EV brighter for the check and put back at the end.`);
    await kit.ask("Are they selected?");
    const { photos } = await kit.client.request("get_selection", { max: MOST });
    kit.say(`Exporting ${photos.length} photos, a few seconds each.`);
    const { scene_id } = await toTheEnd(kit, "lr_segment_scenes", {}, "scene_id");
    const uuids = photos.flatMap((p) => p.uuid ?? []);
    const planted: Planted[] = [];
    try {
      await plant(kit, String(scene_id), planted);
      await exportAll(kit, uuids, path.join(kit.out, "exports"));
      const j: Json = await toTheEnd(kit, "lr_audit_exports", { scene_id }, "audit_id");
      kit.finding("exports", j);
      const odd: Json[] = [];
      for (let page = 1; page <= Number(j["pages"] ?? 0); page++) odd.push(...((page === 1 ? j : await kit.call("lr_audit_exports", { audit_id: j["audit_id"], page }))["list"] as Json[]));
      await kit.step("the photos made brighter for the check are found", async () => ({
        checks: Object.fromEntries(planted.map((p) => [p.filename, (odd.find((o) => o["uuid"] === p.uuid)?.["badges"] as string[] | undefined)?.includes("EXP+") === true])),
        detail: planted.map((p) => odd.find((o) => o["uuid"] === p.uuid) ?? { filename: p.filename, not_listed: true }),
      }));
      if (!Number(j["odd"])) {
        const said = await kit.ask("No file stands out from its scene. Do they all look even to you?");
        return kit.step("nothing stands out", async () => ({ checks: { yes: /^y/i.test(said) }, detail: said }));
      }
      const def = TOOL_DEFS.find((d) => d.name === "lr_audit_exports")!;
      for (let page = 1; page <= Number(j["pages"]); page++) {
        const { image } = await def.run(kit.tools, { audit_id: j["audit_id"], page });
        if (!image) continue;
        const file = path.join(kit.out, `odd-${page}.jpg`);
        writeFileSync(file, image);
        if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore" }).unref();
      }
      kit.say(`The sheet is open in your picture viewer: ${String(j["odd"])} files, each with a similar one of its scene to its right.`);
      for (const [name, question] of [
        ["the odd files", "Do most of the numbered files look different from the one beside them?"],
        ["the reasons", "Do the words above them (EXP+ brighter, WB-WARM warmer, ...) fit?"],
      ] as const) {
        const said = await kit.ask(question);
        await kit.step(name, async () => ({ checks: { yes: /^y/i.test(said) }, detail: said }));
      }
    } finally {
      await putBack(kit, planted);
    }
  },
};
