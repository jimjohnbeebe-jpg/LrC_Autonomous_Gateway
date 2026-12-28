// P5 (issue #398): what Lightroom's own Edit in Photoshop does when a script calls it: a dialog, where the file goes, its
// format, and whether it is stacked with the photo.

import { readdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { ParityCheck } from "../check.js";
import { openInDevelop, RAW, spike } from "../lab.js";

export const check: ParityCheck = {
  title: "what Edit in Photoshop does",
  issues: [398],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos([RAW]);
    if ((await kit.ask("The next step opens a test photo in Photoshop. Is Photoshop installed and may it open now?")) !== "y") return;
    await openInDevelop(kit, photo!.uuid);
    kit.finding("the call", await spike(kit, "photoshop", { photo_uuid: photo!.uuid }));
    await kit.ask("Did Lightroom show a dialog before Photoshop opened the photo? If one is open now, click its Edit button first.");
    await kit.ask("In Photoshop, wait for the photo, press Ctrl+S, then close the photo there. Did it save without asking for a name?");
    await kit.step("what came back", async () => {
      await new Promise((r) => setTimeout(r, 5000));
      const dir = path.dirname(photo!.path);
      const files = readdirSync(dir);
      const made = files.find((f) => /-Edit/i.test(f));
      const meta = made ? await sharp(path.join(dir, made)).metadata().then((m) => ({ format: m.format, width: m.width, height: m.height, depth: m.depth }), (e: unknown) => String(e).slice(0, 100)) : null;
      const found = await kit.call("lr_search_photos", { filename: photo!.filename.replace(/\.[^.]+$/, ""), limit: 10 });
      kit.finding("what came back", { files, meta, in_catalog: found["photos"] });
      return { checks: { "a new file is beside the photo": made !== undefined }, detail: null };
    });
    await kit.ask("In the Library grid, are the two test photos in one stack (a small number on the first)?");
  },
};
