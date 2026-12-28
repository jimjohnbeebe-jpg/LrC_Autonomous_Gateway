// lr_browse_files and lr_import_photos `files` (GitHub issue #405). No Lightroom in the first part: the bridge gate counts
// its calls. The card's raws are built by helpers\raw-files.ts; the import runs against the simulated Lightroom.

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { CULLING_DEFS } from "../src/mcp/defs-culling.js";
import { Tools } from "../src/mcp/index.js";
import { browseFiles, type BrowseArgs } from "../src/mcp/tools-browse.js";
import { PreviewService } from "../src/preview/index.js";
import { nef, picture, type Shot } from "./helpers/raw-files.js";
import { client, fails, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let bridge = 0;
let tools: Tools;
let card: string;
/** One scene sharp, the same out of focus, the same brighter, and two others. */
let shots: Record<"sharp" | "soft" | "bright" | "other" | "third", Buffer>;
beforeAll(async () => {
  const [a, soft, bright, other, third] = await Promise.all([picture(900, 600), picture(900, 600, { blur: 4 }), picture(900, 600, { light: 1.2 }), picture(900, 600, { seed: 2 }), picture(900, 600, { seed: 5 })]);
  shots = { sharp: a!, soft: soft!, bright: bright!, other: other!, third: third! };
});
beforeEach(() => {
  bridge = 0;
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    onCallStart: () => void bridge++,
    ensureBridge: () => {
      bridge++;
      return client.waitConnected(2000).then(() => undefined);
    },
  });
  card = path.join(tmp, "DCIM");
  mkdirSync(path.join(card, "100"), { recursive: true });
});

const at = (second: number, light = 0): Shot => ({ orientation: 1, date: `2026:09:06 11:12:${String(second).padStart(2, "0")}`, exposure: [[2 ** light, 250], [4, 1], 100] });
const put = (name: string, content: Buffer | string) => writeFileSync(path.join(card, name), content);
const under = (name: string) => path.join("100", name);
/** Three frames of a burst, the second the sharp one, with a sidecar; three of a bracket; one alone; one broken. */
const shoot = () => {
  put(under("A1.NEF"), nef([shots.soft], at(1)));
  put(under("A2.NEF"), nef([shots.sharp], at(2)));
  put(under("A2.xmp"), "settings");
  put(under("A2.JPG"), shots.sharp);
  put(under("A3.NEF"), nef([shots.soft], at(3)));
  put(under("B1.NEF"), nef([shots.other], at(20)));
  put(under("B2.NEF"), nef([shots.other], at(21, 1)));
  put(under("B3.NEF"), nef([shots.other], at(22, 2)));
  put(under("C1.NEF"), Buffer.from("broken"));
  put(under("D1.NEF"), nef([shots.third], at(40)));
  put("readme.txt", "no photo");
};
const all = { now: () => 0, ms: 1e9 };
const browse = (args: Omit<BrowseArgs, "source"> & { source?: string }, budget = all) => tools.call((ctx, a: BrowseArgs) => browseFiles(ctx, a, budget), { source: card, ...args });
type Cell = Record<string, unknown> & { file: string };
const cellsOf = (json: Record<string, unknown>) => json["cells"] as Cell[];

describe("lr_browse_files", () => {
  it("shows a folder as a numbered sheet, without Lightroom and without writing", async () => {
    shoot();
    const before = readdirSync(card, { recursive: true }).map((f) => [f, statSync(path.join(card, String(f))).mtimeMs]);
    const { json, image } = await browse({});
    expect(cellsOf(json).map((c) => c.file)).toEqual(["A1", "A2", "A3", "B1", "B2", "B3", "D1"].map((n) => under(`${n}.NEF`)));
    expect(cellsOf(json)[1]).toEqual({ n: 2, file: under("A2.NEF"), source: "camera_jpeg", captured: "2026-09-06 11:12:02", beside: ["A2.JPG", "A2.xmp"] });
    expect(json["failed"]).toMatchObject([{ file: under("C1.NEF") }]);
    expect(json["counts"]).toEqual({ photos: 8, shown: 7, looked_at: 8, failed: 1, not_yet: 0 });
    expect(json).not.toHaveProperty("suggested");
    expect(json["note"]).toContain("not Lightroom's");
    const sheet = json["sheet"] as { width: number; height: number };
    expect(await sharp(image).metadata()).toMatchObject({ format: "jpeg", width: sheet.width, height: sheet.height });
    expect(bridge).toBe(0);
    expect(plugin.received.filter((r) => r.name !== "hello")).toEqual([]);
    expect(readdirSync(card, { recursive: true }).map((f) => [f, statSync(path.join(card, String(f))).mtimeMs])).toEqual(before);
  });

  it("group: a burst is one cell with its sharpest frame, a bracket keeps every frame", async () => {
    shoot();
    const { json } = await browse({ group: true });
    const [a, b, d] = cellsOf(json);
    expect(a).toMatchObject({ file: under("A2.NEF"), frames: ["A1", "A2", "A3"].map((n) => under(`${n}.NEF`)), sharpest: "clear" });
    expect(b).toMatchObject({ frames: ["B1", "B2", "B3"].map((n) => under(`${n}.NEF`)), different_exposures: true });
    expect(b).not.toHaveProperty("sharpest");
    expect(d).toMatchObject({ file: under("D1.NEF") });
    expect(json["suggested"]).toEqual(["A2", "B1", "B2", "B3", "D1"].map((n) => under(`${n}.NEF`)));
  });

  it("group: frames far apart in time, or of another scene, stay apart, and equals are close", async () => {
    put("1.NEF", nef([shots.sharp], at(1)));
    put("2.NEF", nef([shots.sharp], at(2)));
    put("3.NEF", nef([shots.sharp], at(30)));
    put("4.NEF", nef([shots.other], at(31)));
    put("5.jpg", shots.other); // no date: joins nothing
    const { json } = await browse({ group: true });
    expect(cellsOf(json).map((c) => c["frames"] ?? c.file)).toEqual([["1.NEF", "2.NEF"], "3.NEF", "4.NEF", "5.jpg"]);
    expect(cellsOf(json)[0]).toMatchObject({ sharpest: "close" });
  });

  it("goes on where it stopped: after a full sheet, and after the time is up without cutting a burst", async () => {
    for (let i = 10; i < 33; i++) put(`${i}.jpg`, shots.sharp);
    const one = (await browse({})).json;
    expect(one).toMatchObject({ after: "29.jpg", counts: { shown: 20, not_yet: 3 } });
    const two = (await browse({ after: String(one["after"]) })).json;
    expect(cellsOf(two).map((c) => c.file)).toEqual(["30.jpg", "31.jpg", "32.jpg"]);
    expect(two).not.toHaveProperty("after");

    const other = path.join(tmp, "burst");
    mkdirSync(other);
    writeFileSync(path.join(other, "0.NEF"), nef([shots.other], at(0)));
    for (let i = 1; i < 7; i++) writeFileSync(path.join(other, `${i}.NEF`), nef([shots.sharp], at(10 + i)));
    let ticks = 0;
    const late = () => ({ now: () => (ticks += 10), ms: 5 });
    const first = (await browse({ source: other, group: true }, late())).json;
    expect(cellsOf(first).map((c) => c.file)).toEqual(["0.NEF"]);
    expect(first).toMatchObject({ after: "0.NEF", counts: { not_yet: 6 } });
    const rest = (await browse({ source: other, group: true, after: "0.NEF" })).json;
    expect(cellsOf(rest)[0]!["frames"]).toHaveLength(6);
    expect((await fails(browse({ after: "nowhere.jpg" }))).code).toBe("NOT_FOUND");
  });

  it("shows one photo large, a part of it at full size, and a JPEG beside a raw", async () => {
    shoot();
    const one = await browse({ files: [under("D1.NEF")] });
    expect(one.json).toMatchObject({ file: under("D1.NEF"), source: "camera_jpeg", width: 900, height: 600, exposure: { seconds: 0.004, iso: 100 } });
    const part = await browse({ source: path.join(card, under("D1.NEF")), region: { x: 0.5, y: 0, w: 0.5, h: 0.5 } });
    expect(part.json).toMatchObject({ file: "D1.NEF", width: 450, height: 300, scale: 1 });
    expect((await browse({ files: [under("A2.JPG")] })).json).toMatchObject({ file: under("A2.JPG"), source: "file" });
    expect(cellsOf((await browse({ files: [under("D1.NEF"), under("A1.NEF")] })).json).map((c) => c.file)).toEqual([under("A1.NEF"), under("D1.NEF")]);
  });

  it("refuses what it must not open, and says what it cannot show", async () => {
    shoot();
    writeFileSync(path.join(tmp, "outside.jpg"), shots.sharp);
    expect((await fails(browse({ files: [path.join("..", "outside.jpg")] }))).code).toBe("NOT_FOUND");
    expect((await fails(browse({ source: path.join(card, "readme.txt") }))).code).toBe("BAD_ARGUMENTS");
    expect((await fails(browse({ source: "//server/share" }))).code).toBe("BAD_ARGUMENTS");
    expect((await fails(browse({ source: path.join(card, "none") }))).code).toBe("NOT_FOUND");
    expect((await fails(browse({ region: { x: 0, y: 0, w: 1, h: 1 } }))).code).toBe("BAD_ARGUMENTS");
    expect((await fails(browse({ files: [under("C1.NEF")] }))).code).toBe("NOT_READABLE");
    expect(CULLING_DEFS.find((d) => d.name === "lr_browse_files")).toMatchObject({ annotations: { readOnlyHint: true } });
  });
});

describe("lr_import_photos files", () => {
  const imported = () => plugin.received.filter((r) => r.name === "import_photo").map((r) => path.basename(String(r.payload["path"])));

  it("imports only the chosen photos, each copied with its sidecar and its JPEG", async () => {
    shoot();
    const to = path.join(tmp, "Photos");
    const { json } = await tools.importPhotos({ source: card, copy_to: to, files: [under("D1.NEF"), under("A2.NEF")] });
    expect(imported()).toEqual(["A2.NEF", "D1.NEF"]);
    expect(json).toMatchObject({ found: 2, not_chosen: 6, skipped_sidecar_jpegs: 1 });
    expect(readdirSync(path.join(to, "100")).sort()).toEqual(["A2.JPG", "A2.NEF", "A2.xmp", "D1.NEF"]);
  });

  it("refuses the whole call for a name that is not there, a paired JPEG, or a source that is one file", async () => {
    shoot();
    const to = path.join(tmp, "Photos");
    expect((await fails(tools.importPhotos({ source: card, copy_to: to, files: [under("A1.NEF"), under("Z9.NEF")] }))).code).toBe("NOT_FOUND");
    expect((await fails(tools.importPhotos({ source: card, copy_to: to, files: [under("A2.JPG")] }))).code).toBe("PAIRED_JPEG");
    expect((await fails(tools.importPhotos({ source: path.join(card, under("A1.NEF")), files: ["A1.NEF"] }))).code).toBe("BAD_ARGUMENTS");
    expect([imported(), existsSync(to)]).toEqual([[], false]);
  });
});
