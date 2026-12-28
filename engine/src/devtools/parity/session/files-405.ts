import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { browseFiles, type BrowseArgs } from "../../../mcp/tools-browse.js";
import type { ParityCheck } from "../check.js";

const FILES = ["20260907-_OZ80093.NEF", "20260906-_OZ80005.NEF"];

export const check: ParityCheck = {
  title: "photos looked at before import",
  issues: [405],
  asks: true,
  run: async (kit) => {
    for (const [i, name] of FILES.entries()) {
      await kit.step(`the camera's picture of raw ${i + 1}`, async () => {
        const { json, image } = await kit.tools.call((ctx, a: BrowseArgs) => browseFiles(ctx, a), { source: kit.fixture(name) });
        const file = path.join(kit.out, `picture-${i + 1}.jpg`);
        writeFileSync(file, image!);
        spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore", windowsHide: true }).unref();
        kit.say("A picture opens in your image viewer: a photo that Lightroom did not render, as the engine shows it before import.");
        const upright = await kit.ask("Is it upright?");
        const sharp = await kit.ask("Zoomed in, is it sharp enough to judge the focus?");
        return { checks: { upright: upright === "y", "sharp enough": sharp === "y" }, detail: json };
      });
    }
  },
};
