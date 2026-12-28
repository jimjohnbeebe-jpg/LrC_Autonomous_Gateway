// files:check part 405 (GitHub issue #405): lr_browse_files on real raws, and lr_import_photos with only the chosen ones. The
// browsing goes through tools whose bridge refuses every call, so a pass shows that Lightroom is not needed. Whether a
// picture is upright is measured: of its four turns, the one most like Lightroom's own render must be the one shown.

import { copyFileSync, linkSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { Tools } from "../mcp/index.js";
import { browseFiles, type BrowseArgs } from "../mcp/tools-browse.js";
import { dHash, hashDistance } from "../metrics/index.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call, step, type Json, type StepLog } from "./library-check.js";

/** How many files the timed folder holds: the number issue #405's review asks a time for. */
const MANY = 500;
/** A picture to judge focus on has at least this long edge [inference: the figure, a 1620 px preview passes]. */
const LARGE = 1600;

/** What this part needs of files-check.ts Deps; `many`: how many files are timed. */
type BrowseDeps = StepLog & { client: BridgeClient; dir: string; run: string; raws: [string, string]; many?: number };

export async function browse(d: BrowseDeps): Promise<void> {
  const many = d.many ?? MANY;
  const map = loadDefaultParamMap();
  const closed = new Tools({ client: d.client, map, previews: new PreviewService(d.client), intents: new IntentLibrary({ map }), sessionLogDir: d.dir, engineVersion: "files-check", hud: false, ensureBridge: () => Promise.reject(new Error("lr_browse_files asked for Lightroom")) });
  const look = async (args: BrowseArgs): Promise<{ json: Json; image: Buffer | undefined }> => {
    const out = await closed.call((ctx, a: BrowseArgs) => browseFiles(ctx, a), args);
    return { json: out.json, image: out.image };
  };
  const photos = path.join(d.dir, "photos");
  const card = path.join(d.dir, "card");
  const names = ["1", "2", "3"].map((n) => `${d.run}-card${n}.NEF`) as [string, string, string];
  mkdirSync(card, { recursive: true });
  copyFileSync(path.join(photos, `${d.run}-a.NEF`), path.join(card, names[0]));
  copyFileSync(path.join(photos, `${d.run}-a.xmp`), path.join(card, `${d.run}-card1.xmp`));
  copyFileSync(path.join(photos, `${d.run}-b.NEF`), path.join(card, names[1]));
  writeFileSync(path.join(card, names[2]), "not a raw");

  await step(d, "#405: a folder as a sheet; an unreadable raw fails alone", async () => {
    const { json, image } = await look({ source: card });
    const [cells, failed] = [json["cells"] as Json[], json["failed"] as Json[]];
    return {
      checks: {
        "both raws shown through the camera's own JPEG": cells.length === 2 && cells.every((c) => c["source"] === "camera_jpeg"),
        "each with its capture time": cells.every((c) => typeof c["captured"] === "string"),
        "the sidecar named": JSON.stringify(cells[0]?.["beside"]) === JSON.stringify([`${d.run}-card1.xmp`]),
        "the broken file alone in failed": failed.length === 1 && failed[0]?.["file"] === names[2],
        "a sheet came with it": image !== undefined && (await sharp(image).metadata()).format === "jpeg",
      },
      detail: json,
    };
  });
  for (const [i, uuid] of d.raws.entries()) {
    await step(d, `#405: raw ${i + 1} is upright and large enough to judge focus`, async () => {
      const { json, image } = await look({ source: card, files: [names[i]!] });
      const full = json["camera_picture"] as { width: number; height: number };
      const render = await dHash((await new PreviewService(d.client).render({ longEdge: 800, quality: 80, photoUuid: uuid })).jpeg);
      const distances = await Promise.all([0, 90, 180, 270].map(async (turn) => hashDistance(render, await dHash(await sharp(image).rotate(turn).jpeg().toBuffer()))));
      const part = await look({ source: card, files: [names[i]!], region: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } });
      return {
        checks: {
          [`at least ${LARGE} px`]: Math.max(full.width, full.height) >= LARGE,
          "most like Lightroom's render as shown, not turned": distances.slice(1).every((x) => x > distances[0]!),
          "a part of it comes at full size": part.json["scale"] === 1,
        },
        detail: { one: json, bits_that_differ_at_0_90_180_270: distances, part: part.json },
      };
    });
  }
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
  await step(d, `#405: ${many} files, the time measured`, async () => {
    const folder = path.join(d.dir, "many");
    mkdirSync(folder);
    // Links to the two raws take no space; the disk has the files in memory after the first, so a card is slower.
    for (let n = 0; n < many; n++) linkSync(path.join(photos, `${d.run}-${n % 2 ? "a" : "b"}.NEF`), path.join(folder, `${String(n).padStart(3, "0")}.NEF`));
    const calls: number[] = [];
    let shown = 0;
    let after: string | undefined;
    do {
      const { json } = await look({ source: folder, ...(after !== undefined ? { after } : {}) });
      shown += (json["cells"] as Json[]).length;
      calls.push(Number((json["timings"] as Json)["total_ms"]));
      after = json["after"] as string | undefined;
    } while (after !== undefined && calls.length < many);
    return { checks: { "every file shown": shown === many }, detail: { shown, calls: calls.length, total_ms: Math.round(calls.reduce((a, b) => a + b, 0)), slowest_call_ms: Math.max(...calls) } };
  });
}
