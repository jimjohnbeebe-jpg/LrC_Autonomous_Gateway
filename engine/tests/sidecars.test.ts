// GitHub issue #411: a raw and its sidecars (.xmp and .acr) are one group, named, skipped and overwritten together by an
// export (library\files.ts placeExport) and copied together by lr_import_photos' copy_to (library\import-copy.ts).

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { copyForImport, placeExport, type OnExisting } from "../src/library/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, map, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
afterEach(() => vi.restoreAllMocks());

const write = (dir: string, files: Record<string, string>): string => {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
};
const read = (dir: string): Record<string, string> => Object.fromEntries(readdirSync(dir).sort().map((n) => [n, readFileSync(path.join(dir, n), "utf8")]));

describe("placeExport keeps a raw and its sidecars together (issue #411)", () => {
  let count = 0;
  const place = async (exported: Record<string, string>, there: Record<string, string>, onExisting: OnExisting, written?: Set<string>) => {
    const exportDir = path.join(tmp, "exports");
    const dir = write(path.join(exportDir, `req-${++count}`), exported);
    const folder = write(path.join(tmp, "out"), there);
    const placed = await placeExport(exportDir, dir, Object.keys(exported).map((n) => path.join(dir, n)), folder, onExisting, written);
    return { placed: placed.map((p) => `${path.basename(p.file)} ${p.status}`), folder: read(folder) };
  };
  const NEW = { "IMG.NEF": "new raw", "IMG.xmp": "new xmp", "IMG.ACR": "new acr" };

  it("rename: gives all three the raw's number, whichever file Lightroom lists first", async () => {
    const r = await place({ "IMG.ACR": "new acr", "IMG.xmp": "new xmp", "IMG.NEF": "new raw" }, { "IMG.NEF": "old raw" }, "rename");
    expect(r.placed.sort()).toEqual(["IMG-2.ACR renamed", "IMG-2.NEF renamed", "IMG-2.xmp renamed"]);
    expect(r.folder).toEqual({ "IMG.NEF": "old raw", "IMG-2.NEF": "new raw", "IMG-2.xmp": "new xmp", "IMG-2.ACR": "new acr" });
  });

  it("rename: a free raw name with a taken sidecar name moves the whole group to the next free number", async () => {
    const r = await place(NEW, { "IMG.xmp": "another's xmp", "IMG-2.acr": "another's acr" }, "rename");
    expect(r.folder).toEqual({ "IMG.xmp": "another's xmp", "IMG-2.acr": "another's acr", "IMG-3.NEF": "new raw", "IMG-3.xmp": "new xmp", "IMG-3.ACR": "new acr" });
  });

  it("rename: a name taken only while the group is being copied leaves none of the group there", async () => {
    // A stale check: IMG.xmp reads as free although it is there, as if made just after the check (issue #76).
    const access = fs.access.bind(fs);
    vi.spyOn(fs, "access").mockImplementationOnce(async () => { throw new Error("ENOENT"); }).mockImplementationOnce(async () => { throw new Error("ENOENT"); }).mockImplementation(access);
    const r = await place({ "IMG.NEF": "new raw", "IMG.xmp": "new xmp" }, { "IMG.xmp": "another's xmp" }, "rename");
    expect(r.folder).toEqual({ "IMG.xmp": "another's xmp", "IMG-2.NEF": "new raw", "IMG-2.xmp": "new xmp" });
  });

  it("skip: writes none of the group when one of its names is taken", async () => {
    const r = await place(NEW, { "IMG.NEF": "old raw" }, "skip");
    expect(r.placed).toEqual(["IMG.NEF skipped", "IMG.xmp skipped", "IMG.ACR skipped"]);
    expect(r.folder).toEqual({ "IMG.NEF": "old raw" });
  });

  it("overwrite: replaces the group, and a name this export wrote moves the next group whole", async () => {
    const written = new Set<string>();
    const first = await place(NEW, { "IMG.NEF": "old raw", "IMG.xmp": "old xmp" }, "overwrite", written);
    expect(first.placed).toEqual(["IMG.NEF overwritten", "IMG.xmp overwritten", "IMG.ACR written"]);
    expect(first.folder).toEqual({ "IMG.NEF": "new raw", "IMG.xmp": "new xmp", "IMG.ACR": "new acr" });
    const second = await place({ "IMG.NEF": "raw two", "IMG.xmp": "xmp two" }, {}, "overwrite", written);
    expect(second.placed).toEqual(["IMG-2.NEF renamed", "IMG-2.xmp renamed"]);
  });

  it("overwrite: leaves every old file as it was when a new one cannot be brought to the folder", async () => {
    const rename = fs.rename.bind(fs);
    vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(from).endsWith("IMG.xmp")) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
      return rename(from, to);
    });
    await expect(place({ "IMG.NEF": "new raw", "IMG.xmp": "new xmp" }, { "IMG.NEF": "old raw", "IMG.xmp": "old xmp" }, "overwrite")).rejects.toThrow(/EBUSY/);
    expect(read(path.join(tmp, "out"))).toEqual({ "IMG.NEF": "old raw", "IMG.xmp": "old xmp" });
    expect(read(path.join(tmp, "exports", `req-${count}`))).toEqual({ "IMG.NEF": "new raw", "IMG.xmp": "new xmp" });
  });

  it("does not take a RAW+JPEG pair as a group: the sidecar is the raw's, the JPEG has its own result", async () => {
    const r = await place({ "IMG.JPG": "new jpeg", "IMG.NEF": "new raw", "IMG.xmp": "new xmp" }, { "IMG.NEF": "old raw" }, "skip");
    expect(r.placed.sort()).toEqual(["IMG.JPG written", "IMG.NEF skipped", "IMG.xmp skipped"]);
  });

  it("places an export without sidecars as before, a stranger's sidecar of that name aside", async () => {
    const r = await place({ "IMG.jpg": "new jpeg" }, { "IMG.xmp": "a raw's" }, "rename");
    expect(r.placed).toEqual(["IMG.jpg written"]);
  });
});

describe("copy_to brings a raw's sidecars (issue #411)", () => {
  let tools: Tools;
  beforeEach(() => {
    tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  });
  const CARD = { "IMG.NEF": "raw", "IMG.Xmp": "xmp", "IMG.ACR": "acr", "IMG2.acr": "a stranger's", "IMG.wav": "a memo" };

  it("copies .xmp and .acr in any letter case, and dry_run lists where both would go", async () => {
    const source = write(path.join(tmp, "card"), CARD);
    const copyTo = path.join(tmp, "Photos");
    const dry = await tools.importPhotos({ source, copy_to: copyTo, dry_run: true });
    expect(dry.json["planned"]).toEqual([expect.objectContaining({ path: path.join(copyTo, "IMG.NEF"), sidecars: [path.join(copyTo, "IMG.ACR"), path.join(copyTo, "IMG.Xmp")] })]);
    expect(existsSync(copyTo)).toBe(false);
    await tools.importPhotos({ source, copy_to: copyTo });
    expect(read(copyTo)).toEqual({ "IMG.NEF": "raw", "IMG.Xmp": "xmp", "IMG.ACR": "acr" });
  });

  it("dry_run names no sidecars for a file without them, or one imported where it is", async () => {
    const source = write(path.join(tmp, "card"), CARD);
    expect((await tools.importPhotos({ source, dry_run: true })).json["planned"]).toEqual([expect.not.objectContaining({ sidecars: expect.anything() })]);
    rmSync(path.join(source, "IMG.Xmp"));
    rmSync(path.join(source, "IMG.ACR"));
    expect((await tools.importPhotos({ source, copy_to: path.join(tmp, "Photos"), dry_run: true })).json["planned"]).toEqual([expect.not.objectContaining({ sidecars: expect.anything() })]);
  });

  it("copies nothing of the group when another photo's sidecar has the name there", async () => {
    const source = write(path.join(tmp, "card"), CARD);
    const copyTo = write(path.join(tmp, "Photos"), { "IMG.acr": "another photo's" });
    await expect(copyForImport(path.join(source, "IMG.NEF"), path.join(copyTo, "IMG.NEF"))).rejects.toThrow(/different file/);
    expect(read(copyTo)).toEqual({ "IMG.acr": "another photo's" });
  });

  it("makes up for a sidecar missing beside an earlier copy, but not beside one edited since", async () => {
    const source = write(path.join(tmp, "card"), CARD);
    const copyTo = write(path.join(tmp, "Photos"), { "IMG.NEF": "raw", "IMG.xmp": "xmp" });
    await copyForImport(path.join(source, "IMG.NEF"), path.join(copyTo, "IMG.NEF"));
    expect(existsSync(path.join(copyTo, "IMG.ACR"))).toBe(true);
    rmSync(path.join(copyTo, "IMG.ACR"));
    writeFileSync(path.join(copyTo, "IMG.xmp"), "edited by Lightroom");
    await copyForImport(path.join(source, "IMG.NEF"), path.join(copyTo, "IMG.NEF"));
    expect(readFileSync(path.join(copyTo, "IMG.xmp"), "utf8")).toBe("edited by Lightroom");
    expect(existsSync(path.join(copyTo, "IMG.ACR"))).toBe(false);
  });

  it("leaves a pair's sidecars to the raw when separate_jpegs imports the JPEG too", async () => {
    const source = write(path.join(tmp, "card"), { "IMG.JPG": "jpeg", "IMG.NEF": "raw", "IMG.xmp": "xmp" });
    const dry = await tools.importPhotos({ source, copy_to: path.join(tmp, "Photos"), separate_jpegs: true, dry_run: true });
    expect((dry.json["planned"] as Array<{ sidecars?: string[] }>).map((p) => p.sidecars?.length ?? 0)).toEqual([0, 1]);
  });
});
