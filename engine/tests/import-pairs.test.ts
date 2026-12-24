// Issue #283: lr_import_photos takes a RAW+JPEG pair as one photo (library\raw-jpeg.ts), against the simulated
// Lightroom (helpers\lightroom-sim-files.ts), which holds no sidecars: what Lightroom does with the JPEG is not
// tested here. The raws are TIFF headers built in helpers\exif.ts, as fixtures are never committed (rule 04).

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeError, type HelloResult } from "../src/bridge/index.js";
import { IntentLibrary } from "../src/intents/index.js";
import { FILE_DEFS } from "../src/mcp/defs-files.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { jpeg, tiff } from "./helpers/exif.js";
import { client, fails, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
afterEach(() => vi.restoreAllMocks());

let tools: Tools;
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
});

const folder = (name: string, files: Record<string, string | Buffer>) => {
  const dir = path.join(tmp, name);
  mkdirSync(dir, { recursive: true });
  for (const [file, content] of Object.entries(files)) writeFileSync(path.join(dir, file), content);
  return dir;
};
/** Two pairs (one JPEG in upper case, one .jpeg), a raw and a JPEG on their own; the pair's frames 0.4 s apart. */
const card = () =>
  folder("DCIM", {
    "P1.NEF": tiff(true, "2026:09:06 11:12:07", "1"),
    "P1.JPG": "jpeg one",
    "P2.NEF": tiff(true, "2026:09:06 11:12:07", "5"),
    "P2.jpeg": "jpeg two",
    "Q3.NEF": tiff(true, "2026:09:07 08:00:00"),
    "alone.jpg": "a phone photo",
  });
const imports = () => plugin.received.filter((r) => r.name === "import_photo").map((r) => r.payload["path"] as string);
const names = () => imports().map((p) => path.basename(p));
const all = { now: () => 0, ms: 1e9 };

describe("lr_import_photos RAW+JPEG pairs in a folder (issue #283)", () => {
  it("imports one photo per pair and counts the JPEGs, in dry_run too", async () => {
    const source = card();
    const dry = await tools.importPhotos({ source, dry_run: true }, all);
    expect(dry.json).toMatchObject({ found: 4, skipped_sidecar_jpegs: 2 });
    expect((dry.json["planned"] as unknown[]).length).toBe(4);
    const out = await tools.importPhotos({ source }, all);
    expect(names()).toEqual(["P1.NEF", "P2.NEF", "Q3.NEF", "alone.jpg"]);
    expect(out.json).toMatchObject({ found: 4, skipped_sidecar_jpegs: 2, failed: [] });
  });

  it("imports both of a pair whose names differ in case, of a DNG pair, and of a pair in two folders; no count then", async () => {
    const source = folder("Apart", { "R.ARW": "raw", "r.JPG": "jpeg", "D.DNG": "dng", "D.JPG": "jpeg", "S.NEF": "raw" });
    folder(path.join("Apart", "jpegs"), { "S.JPG": "jpeg" });
    const out = await tools.importPhotos({ source }, all);
    expect(names().sort()).toEqual(["D.DNG", "D.JPG", "R.ARW", "S.JPG", "S.NEF", "r.JPG"]);
    expect(out.json).not.toHaveProperty("skipped_sidecar_jpegs");
  });

  it("imports every file with separate_jpegs", async () => {
    const out = await tools.importPhotos({ source: card(), separate_jpegs: true }, all);
    expect(names().sort()).toEqual(["P1.JPG", "P1.NEF", "P2.NEF", "P2.jpeg", "Q3.NEF", "alone.jpg"]);
    expect(out.json).not.toHaveProperty("skipped_sidecar_jpegs");
    const s = FILE_DEFS.find((d) => d.name === "lr_import_photos")?.schema as (typeof FILE_DEFS)[number]["schema"];
    expect(s.parse({ source: "C:\\Card", separate_jpegs: true })).toMatchObject({ separate_jpegs: true });
  });

  it("names the JPEG of a raw that failed, as neither was imported", async () => {
    const source = folder("Fails", { "C.CR3": "no tiff header", "C.JPG": "jpeg", "E.CR3": "no tiff header" });
    const out = await tools.importPhotos({ source, copy_to: path.join(tmp, "Photos"), name_template: "{yyyy}-{name}" }, all);
    const failed = out.json["failed"] as Array<Record<string, unknown>>;
    expect(failed.map((f) => f["sidecar_jpegs"])).toEqual([[path.join(source, "C.JPG")], undefined]);
    expect(out.json["skipped_sidecar_jpegs"]).toBe(1);
  });

  it("takes a pair as one frame of a stack_gap_seconds group", async () => {
    const hello = client.hello() as HelloResult;
    vi.spyOn(client, "hello").mockReturnValue({ ...hello, plugin_version: "1.9.0" });
    const source = card();
    const dry = await tools.importPhotos({ source, stack_gap_seconds: 0.5, dry_run: true }, all);
    expect(dry.json["groups"]).toEqual([[path.join(source, "P1.NEF"), path.join(source, "P2.NEF")]]);
    const out = await tools.importPhotos({ source, stack_gap_seconds: 0.5 }, all);
    expect((out.json["imported"] as Array<{ stack?: unknown }>).map((p) => p.stack)).toEqual([undefined, { top_uuid: "SIM-IMP-1", position: 2, count: 2 }, undefined, undefined]);
  });
});

describe("lr_import_photos RAW+JPEG pairs with copy_to (issue #283)", () => {
  const TEMPLATES = { folder_template: "{yyyy}-{mm}-{dd}", name_template: "{yyyy}{mm}{dd}-{name}" };

  it("copies each JPEG beside its raw's copy, under the raw's new name, before the raw is imported", async () => {
    const copyTo = path.join(tmp, "Photos");
    const jpg = path.join(copyTo, "2026-09-06", "20260906-P1.JPG");
    let there: boolean | undefined;
    const real = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation(((...a: Parameters<typeof client.request>) => {
      there ??= a[0] === "import_photo" ? existsSync(jpg) : undefined;
      return real(...a);
    }) as typeof client.request);
    const source = card();
    rmSync(path.join(source, "alone.jpg")); // no capture date
    const out = await tools.importPhotos({ source, copy_to: copyTo, ...TEMPLATES }, all);
    expect(there).toBe(true);
    expect(readFileSync(jpg, "utf8")).toBe("jpeg one");
    expect(readFileSync(path.join(copyTo, "2026-09-06", "20260906-P2.jpeg"), "utf8")).toBe("jpeg two");
    expect(names()).toEqual(["20260906-P1.NEF", "20260906-P2.NEF", "20260907-Q3.NEF"]);
    expect(out.json).toMatchObject({ skipped_sidecar_jpegs: 2, failed: [] });
  });

  it("goes on after an interrupted import, making up for a JPEG that was not copied", async () => {
    const source = card();
    const copyTo = path.join(tmp, "Photos");
    let t = 0;
    const first = await tools.importPhotos({ source, copy_to: copyTo }, { now: () => (t += 10), ms: 5 });
    expect(first.json).toMatchObject({ found: 4, not_yet: 3, resume_after: path.join(source, "P1.NEF"), skipped_sidecar_jpegs: 2 });
    expect(existsSync(path.join(copyTo, "P2.jpeg"))).toBe(false);
    // Stopped between a raw's copy and its JPEG's.
    rmSync(path.join(copyTo, "P1.JPG"));
    const rest = await tools.importPhotos({ source, copy_to: copyTo, resume_after: first.json["resume_after"] as string }, all);
    expect(rest.json).toMatchObject({ skipped_sidecar_jpegs: 2, failed: [] });
    expect(readFileSync(path.join(copyTo, "P2.jpeg"), "utf8")).toBe("jpeg two");
    await tools.importPhotos({ source, copy_to: copyTo }, all);
    expect(readFileSync(path.join(copyTo, "P1.JPG"), "utf8")).toBe("jpeg one");
  });

  it("fails the raw, importing neither, when another JPEG has the copy's name", async () => {
    const source = card();
    const copyTo = folder("Photos", { "P1.JPG": "another shot" });
    const out = await tools.importPhotos({ source, copy_to: copyTo }, all);
    expect(out.json["failed"]).toEqual([expect.objectContaining({ file: path.join(source, "P1.NEF"), code: "COPY_FAILED", sidecar_jpegs: [path.join(source, "P1.JPG")] })]);
    expect(names()).toEqual(["P2.NEF", "Q3.NEF", "alone.jpg"]);
    expect(readFileSync(path.join(copyTo, "P1.JPG"), "utf8")).toBe("another shot");
  });
});

describe("lr_import_photos RAW+JPEG pairs, a second run and a stopped one (issue #283)", () => {
  it("still finds the raw when the JPEG's copy was changed since, and leaves that copy alone", async () => {
    const source = card();
    const copyTo = path.join(tmp, "Photos");
    await tools.importPhotos({ source, copy_to: copyTo }, all);
    writeFileSync(path.join(copyTo, "P1.JPG"), "edited since");
    plugin.received.length = 0;
    const out = await tools.importPhotos({ source, copy_to: copyTo }, all);
    expect(out.json["failed"]).toEqual([]);
    expect(names()).toContain("P1.NEF");
    const photos = [...(out.json["imported"] as object[]), ...(out.json["already_in_catalog"] as object[])];
    expect(photos).toContainEqual(expect.objectContaining({ source: path.join(source, "P1.NEF"), sidecar_jpegs_differ: [path.join(copyTo, "P1.JPG")] }));
    expect(readFileSync(path.join(copyTo, "P1.JPG"), "utf8")).toBe("edited since");
  });

  it("copies neither when another JPEG has the name, so a second run fails the same way", async () => {
    const source = card();
    const copyTo = folder("Photos", { "P1.JPG": "another shot" });
    for (let i = 0; i < 2; i++) {
      const out = await tools.importPhotos({ source, copy_to: copyTo }, all);
      expect(out.json["failed"]).toEqual([expect.objectContaining({ code: "COPY_FAILED" })]);
      expect(existsSync(path.join(copyTo, "P1.NEF"))).toBe(false);
    }
  });

  it("copies no JPEG of a raw that has two when the second one's name is taken", async () => {
    const source = folder("Two", { "P.NEF": "raw", "P.JPG": "one", "P.jpeg": "two" });
    const copyTo = folder("Photos", { "P.jpeg": "another shot" });
    const out = await tools.importPhotos({ source, copy_to: copyTo }, all);
    expect(out.json["failed"]).toEqual([expect.objectContaining({ code: "COPY_FAILED" })]);
    expect(readdirSync(copyTo)).toEqual(["P.jpeg"]);
  });

  it("dates a raw the engine cannot read by its JPEG", async () => {
    const source = folder("Canon", { "C.CR3": "no tiff header", "C.JPG": jpeg(tiff(true, "2026:09:06 11:12:07")) });
    const out = await tools.importPhotos({ source, copy_to: path.join(tmp, "Photos"), name_template: "{yyyy}-{name}" }, all);
    expect(out.json["failed"]).toEqual([]);
    expect(names()).toEqual(["2026-C.CR3"]);
    expect(existsSync(path.join(tmp, "Photos", "2026-C.JPG"))).toBe(true);
  });

  it("names a failed raw's JPEG when Lightroom stops answering later", async () => {
    const source = card();
    const copyTo = folder("Photos", { "P1.JPG": "another shot" });
    const real = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation(((...a: Parameters<typeof client.request>) =>
      a[0] === "import_photo" ? Promise.reject(new BridgeError("timeout", "import_photo: no response", true, "import_photo")) : real(...a)) as typeof client.request);
    const err = await fails(tools.importPhotos({ source, copy_to: copyTo }, all));
    expect(err.details).toMatchObject({ failed: [{ item: path.join(source, "P1.NEF"), sidecar_jpegs: [path.join(source, "P1.JPG")] }] });
  });
});

describe("lr_import_photos of one file of a pair (issue #283)", () => {
  it("refuses the JPEG, naming the raw, and imports and copies nothing", async () => {
    const source = card();
    const copyTo = path.join(tmp, "Photos");
    for (const extra of [{}, { dry_run: true }, { copy_to: copyTo }]) {
      const err = await fails(tools.importPhotos({ source: path.join(source, "P1.JPG"), ...extra }, all));
      expect(err.code).toBe("PAIRED_JPEG");
      expect(err.message).toContain(path.join(source, "P1.NEF"));
      expect(err.message).toContain("separate_jpegs");
    }
    expect(imports()).toEqual([]);
    expect(existsSync(copyTo)).toBe(false);
  });

  it("imports it with separate_jpegs, and a JPEG whose raw differs in case or is a DNG without", async () => {
    const source = card();
    await tools.importPhotos({ source: path.join(source, "P1.JPG"), separate_jpegs: true }, all);
    const apart = folder("Apart", { "R.ARW": "raw", "r.JPG": "jpeg", "D.DNG": "dng", "D.JPG": "jpeg" });
    for (const name of ["r.JPG", "D.JPG"]) await tools.importPhotos({ source: path.join(apart, name) }, all);
    expect(names()).toEqual(["P1.JPG", "r.JPG", "D.JPG"]);
  });

  it.runIf(process.platform === "win32")("decides by the names on disk, not by the case typed", async () => {
    const source = card();
    const err = await fails(tools.importPhotos({ source: path.join(source, "p1.jpg") }, all));
    expect(err.message).toContain(path.join(source, "P1.NEF"));
    const apart = folder("Apart", { "R.ARW": "raw", "r.JPG": "jpeg" });
    await tools.importPhotos({ source: path.join(apart, "R.JPG") }, all);
    expect(imports()).toHaveLength(1);
  });

  it("takes the raw's JPEG along: counted, and copied with copy_to", async () => {
    const source = card();
    const copyTo = path.join(tmp, "Photos");
    const out = await tools.importPhotos({ source: path.join(source, "P1.NEF"), copy_to: copyTo }, all);
    expect(out.json).toMatchObject({ found: 1, skipped_sidecar_jpegs: 1 });
    expect(readFileSync(path.join(copyTo, "P1.JPG"), "utf8")).toBe("jpeg one");
  });
});
