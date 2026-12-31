// lr_import_photos `files` (GitHub issue #405): only the named photos of a folder, against the simulated Lightroom.

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { client, fails, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let tools: Tools;
let card: string;
const under = (name: string) => path.join("100", name);
const RAWS = ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "D1"];
beforeEach(() => {
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
  card = path.join(tmp, "DCIM");
  mkdirSync(path.join(card, "100"), { recursive: true });
  for (const name of [...RAWS.map((r) => `${r}.NEF`), "A2.xmp", "A2.JPG"]) writeFileSync(path.join(card, under(name)), name);
});

describe("lr_import_photos files", () => {
  const imported = () => plugin.received.filter((r) => r.name === "import_photo").map((r) => path.basename(String(r.payload["path"])));

  it("imports only the chosen photos, each copied with its sidecar and its JPEG", async () => {
    const to = path.join(tmp, "Photos");
    const { json } = await tools.importPhotos({ source: card, copy_to: to, files: [under("D1.NEF"), under("A2.NEF")] });
    expect(imported()).toEqual(["A2.NEF", "D1.NEF"]);
    expect(json).toMatchObject({ found: 2, not_chosen: 6, skipped_sidecar_jpegs: 1 });
    expect(readdirSync(path.join(to, "100")).sort()).toEqual(["A2.JPG", "A2.NEF", "A2.xmp", "D1.NEF"]);
  });

  it("refuses the whole call for a name that is not there, a paired JPEG, or a source that is one file", async () => {
    const to = path.join(tmp, "Photos");
    expect((await fails(tools.importPhotos({ source: card, copy_to: to, files: [under("A1.NEF"), under("Z9.NEF")] }))).code).toBe("NOT_FOUND");
    expect((await fails(tools.importPhotos({ source: card, copy_to: to, files: [under("A2.JPG")] }))).code).toBe("PAIRED_JPEG");
    expect((await fails(tools.importPhotos({ source: path.join(card, under("A1.NEF")), files: ["A1.NEF"] }))).code).toBe("BAD_ARGUMENTS");
    expect([imported(), existsSync(to)]).toEqual([[], false]);
  });
});
