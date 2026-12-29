// Issue #400, Jim's look: lr_inspect_mask's picture of a sky mask beside Lightroom's own red overlay, and whether a rim
// it found is gone with the sliders at the share it advised.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { callShown } from "../../photo-check.js";
import type { Json } from "../../library-check.js";
import type { Kit, ParityCheck } from "../check.js";

const FILE = "20260906-_OZ80005.NEF";
const STRONG = -2;

/** The picture in Windows' own viewer, so that nobody has to look for the file. */
function show(kit: Kit, name: string, image: Buffer): void {
  const file = path.join(kit.out, name);
  writeFileSync(file, image);
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

export const check: ParityCheck = {
  title: "a mask's real shape beside Lightroom's overlay, and its rim before and after",
  issues: [400],
  asks: true,
  run: async (kit) => {
    const uuid = (await kit.photos([FILE]))[0]!.uuid;
    const develop = () => kit.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    /** One mask pass in a session of its own, kept: lr_inspect_mask runs between sessions. */
    const pass = async (tool: string, args: Json): Promise<Json> => {
      await develop();
      const { session_id } = await kit.call("lr_begin_session", { max_passes: 1, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
      const answer = await kit.call(tool, { session_id, rationale: "parity:session", return_image: "none", ...args });
      await kit.call("lr_end_session", { session_id, outcome: "accept" });
      return answer;
    };
    let id = "";
    let edge: Json = {};
    const look = async (name: string): Promise<boolean> => {
      const { json, image } = await callShown(kit.tools, "lr_inspect_mask", { uuid, mask_id: id });
      edge = (json["edge"] as Json | undefined) ?? {};
      kit.finding(name, { shape: json["shape"], edge, code: json["code"] });
      if (image) show(kit, `${name}.jpg`, image);
      await develop();
      return image !== null;
    };
    await kit.step("a sky mask and its picture", async () => {
      const made = await pass("lr_create_mask", { kind: "sky", name: "AVG xray sky", sliders: { "local.exposure": STRONG } });
      id = String((made["mask"] as Json | undefined)?.["id"] ?? "");
      return { checks: { "the mask was made": id !== "", "the picture came back": id !== "" && (await look("sky")) }, detail: made };
    });
    if (id === "") return;
    await kit.ask("A picture opened. In Lightroom press Shift+W and point at the mask \"AVG xray sky\". Is Lightroom's red the same shape as the red in the picture, with the same soft edge?");
    const fix = /about (\d+) %/.exec(JSON.stringify(edge["fixes"] ?? ""));
    if (!fix) {
      kit.finding("rim", `none to fix (${String(edge["verdict"] ?? edge["reason"])})`);
      await kit.ask("At the skyline in Lightroom, without the red: is the edge of the sky clean, without a rim or a halo?");
      return;
    }
    await kit.ask("At the skyline in Lightroom, without the red: do you see a rim or a halo along the edge of the sky?");
    await kit.step("the sliders at the advised share", async () => {
      const edited = await pass("lr_edit_mask", { mask_id: id, sliders: { "local.exposure": Math.round(STRONG * Number(fix[1])) / 100 } });
      return { checks: { "it was written": edited["code"] === undefined, "the picture came back": await look("sky-fixed") }, detail: edited };
    });
    await kit.ask("Look at the skyline again. Is the rim or halo gone?");
  },
};
