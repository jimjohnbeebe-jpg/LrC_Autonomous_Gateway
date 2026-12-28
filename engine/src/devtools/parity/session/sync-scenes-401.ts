// Jim's part of the light ramp (issue #401): whether a real sunset looks smooth from its first photo to its last.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Json } from "../../library-check.js";
import { TOOL_DEFS } from "../../../mcp/index.js";
import { Skip, type ParityCheck } from "../check.js";

const rows = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
/** What one contact sheet shows. */
const MOST = 20;

export const check: ParityCheck = {
  title: "a sunset that goes smoothly from its first photo's look to its last one's",
  issues: [401],
  asks: true,
  run: async (kit) => {
    kit.say(`In Library, select 5 to ${MOST} photos of one sunset, taken within an hour.`);
    await kit.ask("Are they selected?");
    let cut = await kit.call("lr_segment_scenes", { gap_minutes: 60, sensitivity: "few" });
    while (cut["complete"] === false) cut = await kit.call("lr_segment_scenes", { scene_id: cut["scene_id"] });
    const scene_id = cut["scene_id"];
    const { shown } = (await kit.call("lr_segment_scenes", { scene_id, show: 1, limit: MOST })) as { shown?: Json };
    const list = rows(shown?.["list"]);
    if (list.length < 5) throw new Skip(`the first scene of the selection has ${list.length} photos; it takes at least 5: ${String(cut["code"] ?? "")}`);
    const [first, last] = [list[0] as Json, list.at(-1) as Json];
    kit.say(`In Develop, edit two photos to taste, exposure and white balance too: ${String(first["filename"])} and ${String(last["filename"])}. No masks and no crop: these are not copied.`);
    await kit.ask("Are both edited?");
    const plan = await kit.call("lr_sync_scenes", { scene_id, scenes: [{ scene: 1, source: first["uuid"], ramp_to: last["uuid"] }], edited_photos: "replace", include_rejected: true });
    kit.finding("plan", plan);
    let out = await kit.call("lr_sync_scenes", { plan_id: plan["plan_id"] });
    while (out["complete"] === false) out = await kit.call("lr_sync_scenes", { plan_id: plan["plan_id"] });
    const uuids = list.map((p) => String(p["uuid"]));
    await kit.step("the photos between are written", async () => ({ checks: { complete: out["complete"] === true, "none failed": out["failed"] === undefined }, detail: out }));
    try {
      const sheet = await TOOL_DEFS.find((d) => d.name === "lr_get_contact_sheet")!.run(kit.tools, { uuids, quality: "exact" });
      if (sheet.image) {
        const file = path.join(kit.out, "sunset.jpg");
        writeFileSync(file, sheet.image);
        if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore" }).unref();
      }
      kit.say("The sheet is open in your picture viewer, in the order taken. In Library, the arrow keys go through the same photos.");
      for (const [name, question] of [
        ["smooth", "Does the look go smoothly from the first photo to the last, without a jump in brightness or color?"],
        ["natural", "Does each photo between look right for its moment?"],
      ] as const) {
        const said = await kit.ask(question);
        await kit.step(name, async () => ({ checks: { yes: /^y/i.test(said) }, detail: said }));
      }
    } finally {
      const name = `AVG pre-sync ${String(plan["plan_id"]).slice(0, 4)}`;
      await kit.step("the photos between are put back", async () => {
        const back: Record<string, boolean> = {};
        for (const uuid of uuids.slice(1, -1)) {
          const snapshot = rows((await kit.call("lr_list_snapshots", { uuid }))["snapshots"]).find((s) => s["name"] === name);
          back[uuid] = snapshot !== undefined && (await kit.call("lr_apply_snapshot", { uuid, snapshot_id: snapshot["id"], confirm: true }))["code"] === undefined;
        }
        return { checks: { "all of them": Object.values(back).every(Boolean) }, detail: back };
      });
    }
  },
};
