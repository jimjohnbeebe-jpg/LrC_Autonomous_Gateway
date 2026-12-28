// GitHub issue #423: an original exported with on_existing "overwrite" beside an older .acr this export did not write. The
// .acr is renamed to .acr.old and named; nothing is deleted; "rename" and "skip" leave it alone.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import type { ExportPhotosArgs } from "../src/mcp/tools-export.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
afterEach(() => vi.restoreAllMocks());

let tools: Tools;
let folder: string;
let count: number;
/** What Lightroom writes for each photo, in turn. */
let writes: Array<Record<string, string>>;
const put = (dir: string, files: Record<string, string>): string => {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
};
const there = (): Record<string, string> => Object.fromEntries(readdirSync(folder).sort().map((n) => [n, readFileSync(path.join(folder, n), "utf8")]));

beforeEach(() => {
  const exportDir = path.join(tmp, "exports");
  [folder, count] = [path.join(tmp, "out"), 0];
  writes = [{ "IMG.NEF": "new raw", "IMG.xmp": "new xmp" }];
  plugin.handlers.set("export_photo", (p) => {
    const files = writes[count] ?? {};
    const dir = put(path.join(exportDir, `req-${count++}`), files);
    return { ok: true, payload: { uuid: p["photo_uuid"], filename: "IMG.NEF", dir, files: Object.keys(files).map((n) => path.join(dir, n)), ...(p["remove_location"] !== undefined ? { remove_location: p["remove_location"] } : {}), export_ms: 1 } };
  });
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, exportDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

const OLD = { "IMG.NEF": "old raw", "IMG.xmp": "old xmp", "IMG.acr": "old acr" };
const run = async (over: Partial<ExportPhotosArgs> = {}) =>
  (await tools.exportPhotos({ uuids: ["A"], folder, format: "original", on_existing: "overwrite", ...over })).json["exported"] as Array<{ files: unknown[]; old_sidecars?: unknown[] }>;

describe("an older .acr beside an overwritten raw (issue #423)", () => {
  it("is renamed to .acr.old and named, and a second one does not replace the first", async () => {
    put(folder, OLD);
    writes.push({ "IMG.NEF": "newer raw", "IMG.xmp": "newer xmp" });
    expect((await run())[0]?.old_sidecars).toEqual([{ file: path.join(folder, "IMG.acr"), renamed_to: path.join(folder, "IMG.acr.old") }]);
    expect(there()).toEqual({ "IMG.NEF": "new raw", "IMG.xmp": "new xmp", "IMG.acr.old": "old acr" });
    put(folder, { "IMG.acr": "another old acr" });
    await run();
    expect(there()).toEqual({ "IMG.NEF": "newer raw", "IMG.xmp": "newer xmp", "IMG.acr.old": "old acr", "IMG.acr.old2": "another old acr" });
  });

  it("is renamed too when its own raw is gone, whatever its letter case", async () => {
    put(folder, { "img.ACR": "old acr" });
    await run();
    expect(there()).toEqual({ "IMG.NEF": "new raw", "IMG.xmp": "new xmp", "img.ACR.old": "old acr" });
  });

  it("is overwritten as before when the export has one", async () => {
    put(folder, OLD);
    writes = [{ "IMG.NEF": "new raw", "IMG.xmp": "new xmp", "IMG.acr": "new acr" }];
    expect((await run())[0]).not.toHaveProperty("old_sidecars");
    expect(there()).toEqual({ "IMG.NEF": "new raw", "IMG.xmp": "new xmp", "IMG.acr": "new acr" });
  });

  it("names an older .xmp the export has none for, and leaves it", async () => {
    put(folder, OLD);
    writes = [{ "IMG.NEF": "new raw" }];
    expect((await run())[0]?.old_sidecars).toEqual([
      { file: path.join(folder, "IMG.acr"), renamed_to: path.join(folder, "IMG.acr.old") },
      { file: path.join(folder, "IMG.xmp"), left: expect.stringContaining("only an older .acr is renamed") },
    ]);
    expect(there()).toEqual({ "IMG.NEF": "new raw", "IMG.xmp": "old xmp", "IMG.acr.old": "old acr" });
  });

  it("is left when it may belong to another raw of the same name", async () => {
    put(folder, { "IMG.NEF": "old raw", "IMG.CR3": "another camera's", "IMG.acr": "whose?" });
    expect((await run())[0]?.old_sidecars).toEqual([{ file: path.join(folder, "IMG.acr"), left: "it may belong to IMG.CR3" }]);
    expect(there()["IMG.acr"]).toBe("whose?");
  });

  it("is left and named when it cannot be renamed; the export still counts", async () => {
    put(folder, OLD);
    const rename = fs.rename.bind(fs);
    vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(from).endsWith(".acr")) throw new Error("EBUSY: resource busy");
      return rename(from, to);
    });
    expect((await run())[0]).toMatchObject({ files: [{ status: "overwritten" }, { status: "overwritten" }], old_sidecars: [{ left: expect.stringContaining("EBUSY") }] });
    expect(there()["IMG.acr"]).toBe("old acr");
  });

  it("does not make a failure of an export into a folder that cannot be listed (Greptile, PR #430)", async () => {
    put(folder, OLD);
    vi.spyOn(fs, "readdir").mockRejectedValue(new Error("EACCES: permission denied"));
    expect((await run())[0]).toMatchObject({ files: [{ status: "overwritten" }, { status: "overwritten" }], old_sidecars: [{ file: path.join(folder, "IMG.NEF"), left: expect.stringContaining("EACCES") }] });
  });

  it("is not a file this run wrote for another photo", async () => {
    writes = [{ "IMG.NEF": "one", "IMG.acr": "one's acr" }, { "IMG.NEF": "two" }];
    const out = await run({ uuids: ["A", "B"] });
    expect(out.some((e) => "old_sidecars" in e)).toBe(false);
    expect(there()).toEqual({ "IMG.NEF": "one", "IMG.acr": "one's acr", "IMG-2.NEF": "two" });
  });

  it.each(["rename", "skip"] as const)("stays where it is with %s", async (on_existing) => {
    put(folder, OLD);
    expect((await run({ on_existing }))[0]).not.toHaveProperty("old_sidecars");
    expect(there()).toMatchObject(OLD);
  });

  it("stays beside its raw when a JPEG is exported over an older JPEG", async () => {
    put(folder, { ...OLD, "IMG.jpg": "old jpeg" });
    writes = [{ "IMG.jpg": "new jpeg" }];
    await run({ format: "jpeg" });
    expect(there()).toEqual({ ...OLD, "IMG.jpg": "new jpeg" });
  });
});
