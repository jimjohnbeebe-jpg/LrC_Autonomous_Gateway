// lr_edit_in with Photoshop (issue #398), both ways: Lightroom's own command on a raw, and Photoshop.exe as an approved program, which
// gets a TIFF. Jim saves in Photoshop; whether the save arrives in Lightroom is read from the picture, not asked.

import { statSync } from "node:fs";
import path from "node:path";
import type { ParityCheck } from "../check.js";
import { RAW } from "../lab.js";

export const check: ParityCheck = {
  title: "a photo to Photoshop and back",
  issues: [398],
  asks: true,
  run: async (kit) => {
    const photos = await kit.photos([RAW, RAW]);
    const [own, other] = photos as [(typeof photos)[number], (typeof photos)[number]];

    await kit.step("a raw through Lightroom's own Edit in Photoshop", async () => {
      const sent = await kit.call("lr_edit_in", { uuid: own.uuid, editor: "Photoshop" });
      const opened = await kit.ask("Photoshop is starting. When the photo is open there, press Ctrl+S, then close the photo in Photoshop. Did it open and save?");
      const found = await kit.call("lr_search_photos", { filename: `${path.parse(own.filename).name}-Edit`, limit: 5 });
      const back = (found["photos"] as unknown[] | undefined) ?? [];
      return { checks: { sent: sent["status"] === "sent", opened: opened === "y", "the copy is in the catalog": back.length === 1 }, detail: { sent, back } };
    });

    await kit.step("the list on the Plug-in Manager page", async () => {
      await kit.ask('File > Plug-in Manager, LrC-AVG, box "Photo editors the AI may open": click Add a program, open C:\\Program Files\\Adobe\\Adobe Photoshop 2026 (or your year), choose Photoshop.exe, then click Done. Is it done?');
      const list = await kit.call("lr_edit_in", { uuid: other.uuid });
      const listed = JSON.stringify(list["editors"] ?? "").includes("Photoshop.exe");
      return { checks: { "Photoshop.exe is on the list": listed }, detail: list };
    });

    await kit.step("a TIFF to an approved program", async () => {
      const sent = await kit.call("lr_edit_in", { uuid: other.uuid, editor: "Photoshop" });
      const file = String(sent["file"]);
      const savedAt = (): number => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
      const [before, was] = [savedAt(), typeof sent["uuid"] === "string" ? await kit.lab.render(sent["uuid"], "tiff-before") : null];
      const opened = await kit.ask("Photoshop opens a second photo. Press Ctrl+I there (it turns into a negative), then Ctrl+S, OK in any window of Photoshop, and close the photo. Did it open and save?");
      const saved = savedAt() > before;
      await new Promise((r) => setTimeout(r, 5000));
      const now = typeof sent["uuid"] === "string" ? await kit.lab.render(sent["uuid"], "tiff-after") : null;
      const changed = was !== null && now !== null && !was.equals(now);
      const shown = await kit.ask("In Lightroom's Library grid, does the second photo now show as a negative, on top of a stack of two?");
      return {
        checks: { sent: sent["status"] === "sent", opened: opened === "y", "saved over the same file": saved, "Lightroom renders the saved version": changed, "Jim sees it": shown === "y" },
        detail: sent,
      };
    });

    await kit.ask('Take Photoshop.exe off the list again: Plug-in Manager, LrC-AVG, "Photo editors the AI may open", Clear the list, Done. Is it done?');
  },
};
