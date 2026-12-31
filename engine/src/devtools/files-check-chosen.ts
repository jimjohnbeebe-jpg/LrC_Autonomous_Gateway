// files:check part 405 (GitHub issue #405): lr_import_photos with only the chosen photos of a folder.

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { call, step, type Json, type StepLog } from "./library-check.js";

export async function chosen(d: StepLog & { dir: string; run: string }): Promise<void> {
  const photos = path.join(d.dir, "photos");
  const card = path.join(d.dir, "card");
  const names = ["1", "2", "3"].map((n) => `${d.run}-card${n}.NEF`) as [string, string, string];
  mkdirSync(card, { recursive: true });
  copyFileSync(path.join(photos, `${d.run}-a.NEF`), path.join(card, names[0]));
  copyFileSync(path.join(photos, `${d.run}-b.NEF`), path.join(card, names[1]));
  writeFileSync(path.join(card, names[2]), "not a raw");
  await step(d, "#405: only the chosen photo is imported", async () => {
    const refused = await call(d.tools, "lr_import_photos", { source: card, files: [names[1], `${d.run}-none.NEF`] });
    const j = await call(d.tools, "lr_import_photos", { source: card, files: [names[1]] });
    const [imported, failed] = [j["imported"] as Json[], j["failed"] as Json[]];
    return {
      checks: {
        "a name that is not there refuses the call": refused["code"] === "NOT_FOUND",
        "one photo imported, the chosen one": imported.length === 1 && String(imported[0]?.["path"]).endsWith(names[1]),
        "the others counted, none failed": j["not_chosen"] === 2 && failed.length === 0,
      },
      detail: { refused, j },
    };
  });
}
