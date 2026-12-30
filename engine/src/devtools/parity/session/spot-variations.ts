// Issue #372, Jim's look: a spot removed with generative AI, all its results in one picture, one of them picked; and the
// moves and types on that spot, painted by hand and with a picked result, as Lightroom did not take them before (SPOTS-372.md "Run 4"). Nothing
// is generated anew here: once a clone is applied the spot is no longer generative, and the rest is recorded as not tried.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { call, type Json } from "../../library-check.js";
import type { Kit, ParityCheck } from "../check.js";
import { generativeSteps } from "../spot-steps.js";
import { spotVariations } from "../../../mcp/tools-spot-variations.js";

const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;

/** The picture in Windows' own viewer, so that nobody has to look for the file. */
function show(kit: Kit, name: string, image: Buffer): void {
  const file = path.join(kit.out, name);
  writeFileSync(file, image);
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

export const check: ParityCheck = {
  title: "the results of a generative Remove spot side by side, one picked",
  issues: [372],
  asks: true,
  run: async (kit) => {
    const uuid = (await kit.photos(["20260907-_OZ80093.NEF"]))[0]!.uuid;
    const open = () => kit.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    await open();
    await kit.ask("In Develop press Q, choose Remove and tick Use Generative AI. Paint over one rock and wait until it is gone. Is it gone?");
    const spot = ((await kit.call("lr_spots", { uuid, action: "list" }))["spots"] as Json[] | undefined)?.[0];
    kit.finding("the spot", spot ?? "none");
    const id = String(spot?.["id"] ?? "none");
    let chosen = "";
    await kit.step("the variation sheet", async () => {
      const { json, image } = await kit.tools.call(spotVariations, { uuid, index: 1, id });
      const answer = first(json);
      const all = (answer["variations"] as Json[] | undefined) ?? [];
      chosen = String(all[1]?.["variation_id"] ?? "");
      if (image) show(kit, "variations.jpg", image);
      return { checks: { "a picture came back": image !== undefined, "more than one result": all.length > 1, "the photo was put back": answer["put_back"] === true }, detail: json };
    });
    if (chosen !== "") {
      await kit.ask("A picture opened with the results A, B and so on. Do they differ from each other where the rock was?");
      await kit.step("result B picked", async () => {
        const answer = first(await call(kit.tools, "lr_spot_variations", { uuid, index: 1, id, pick: chosen }));
        await open();
        return { checks: { applied: answer["status"] === "applied" }, detail: answer };
      });
      await kit.ask("Does the photo in Lightroom now show result B?");
    }
    await generativeSteps(kit, uuid);
  },
};
