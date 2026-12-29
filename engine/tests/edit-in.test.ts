// lr_edit_in (GitHub issue #398; the Lua side is plugin\spec\EditIn_spec.lua): only a program on the user's list is started, with
// the file as one argument; the TIFF is checked, named, placed and in the catalog before that; a raw goes through Lightroom's own command.

import { mkdirSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { editIn, startProgram, type EditInArgs, type StartProgram } from "../src/mcp/tools-edit-in.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const AFFINITY = { name: "Affinity", path: "C:\\Program Files\\Affinity & Co\\Photo.exe", exists: true };
let tools: Tools;
let shoot: string;
let editors: Array<typeof AFFINITY>;
let format: string;
/** The TIFF Lightroom writes. */
let tiff: Buffer;
const start = vi.fn<StartProgram>();

const sent = (name: string): Array<Record<string, unknown>> => plugin.received.filter((m) => m["name"] === name).map((m) => m["payload"] as Record<string, unknown>);
const call = async (args: Partial<EditInArgs> = {}) => (await tools.call((ctx, a: EditInArgs) => editIn(ctx, a, start), { uuid: "A", ...args })).json;
const refused = (args: Partial<EditInArgs>) => call(args).then(() => ({ code: "no error", message: "", details: null }), (err: unknown) => toToolError(err));
/** A small RGB TIFF with a color profile; sharp writes no 16-bit one with a profile. */
const picture = (icc: Buffer, bits: 8 | 16): Buffer => {
  const [w, h] = [30, 20];
  const pixels = Buffer.alloc((w * h * 3 * bits) / 8, 0x80);
  const depths = Buffer.from(Uint16Array.of(bits, bits, bits).buffer);
  const at = 8 + 2 + 10 * 12 + 4;
  const tags: Array<[tag: number, type: number, count: number, value: number]> = [
    [256, 4, 1, w], [257, 4, 1, h], [258, 3, 3, at], [259, 3, 1, 1], [262, 3, 1, 2],
    [273, 4, 1, at + 6 + icc.length], [277, 3, 1, 3], [278, 4, 1, h], [279, 4, 1, pixels.length], [34675, 7, icc.length, at + 6],
  ];
  const head = Buffer.alloc(at);
  head.write("II*\0", 0, "latin1");
  head.writeUInt32LE(8, 4);
  head.writeUInt16LE(tags.length, 8);
  tags.forEach(([tag, type, count, value], i) => {
    head.writeUInt16LE(tag, 10 + i * 12);
    head.writeUInt16LE(type, 12 + i * 12);
    head.writeUInt32LE(count, 14 + i * 12);
    head.writeUInt32LE(value, 18 + i * 12);
  });
  return Buffer.concat([head, depths, icc, pixels]);
};

beforeEach(async () => {
  start.mockReset().mockResolvedValue(undefined);
  shoot = path.join(tmp, "shoot");
  mkdirSync(shoot, { recursive: true });
  writeFileSync(path.join(shoot, "DSC_1.NEF"), "raw");
  [editors, format] = [[AFFINITY], "RAW"];
  const sample = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } }).withIccProfile("srgb").tiff().toBuffer();
  tiff = picture((await sharp(sample).metadata()).icc as Buffer, 16);
  const exportDir = path.join(tmp, "exports");
  let n = 0;
  const ok = (payload: Record<string, unknown>) => ({ ok: true as const, payload });
  plugin.handlers.set("edit_in_info", () => ok({ editors, invalid: [], photo: { path: path.join(shoot, "DSC_1.NEF"), file_format: format, filename: "DSC_1.NEF" } }));
  plugin.handlers.set("export_photo", (p) => {
    const dir = path.join(exportDir, `req-${n++}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "DSC_1.tif"), tiff);
    return ok({ uuid: p["photo_uuid"], dir, files: [path.join(dir, "DSC_1.tif")], settings: ["LR_export_colorSpace", "LR_tiff_compressionMethod"], remove_location: false, export_ms: 1 });
  });
  plugin.handlers.set("import_photo", () => ok({ status: "imported", uuid: "NEW", stack: { position: 1, count: 2, collapsed: false, top_uuid: "NEW" } }));
  plugin.handlers.set("select_photo", () => ok({ uuid: "A", local_id: 1 }));
  plugin.handlers.set("edit_in_photoshop", () => ok({ status: "sent" }));
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, exportDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

describe("the editors", () => {
  it("are listed without an editor, and nothing opens", async () => {
    expect(await call()).toMatchObject({ status: "choose", editors: [{ name: "Photoshop" }, { name: "Affinity", path: AFFINITY.path }] });
    expect(start).not.toHaveBeenCalled();
    expect(sent("export_photo")).toEqual([]);
  });

  it("are only those on the user's list: a path, an unknown name and a program that is gone are refused before anything is made", async () => {
    expect((await refused({ editor: AFFINITY.path })).code).toBe("EDITOR_NOT_APPROVED");
    expect((await refused({ editor: "cmd" })).message).toContain("Plug-in Manager");
    editors = [{ ...AFFINITY, exists: false }];
    expect((await refused({ editor: "affinity" })).code).toBe("EDITOR_MISSING");
    expect(start).not.toHaveBeenCalled();
    expect(sent("export_photo")).toEqual([]);
  });
});

describe("an approved program", () => {
  it("gets a new TIFF that is beside the photo and above it in the stack already", async () => {
    const json = await call({ editor: "affinity", color_space: "sRGB" });
    const file = path.join(shoot, "DSC_1-Edit.tif");
    expect(json).toMatchObject({ status: "sent", editor: "Affinity", file, uuid: "NEW", bit_depth: 16, width: 30, height: 20, stack: { position: 1, count: 2 } });
    expect(String(json["color_profile"])).toMatch(/srgb/i);
    expect(sent("export_photo")[0]).toMatchObject({ format: "tiff", bit_depth: 16, remove_location: false, settings: { LR_export_colorSpace: "sRGB" } });
    expect(sent("import_photo")).toEqual([{ path: file, stack_with: "A", stack_position: "above" }]);
    expect(start.mock.calls).toEqual([[AFFINITY.path, file]]);
    expect(readFileSync(file).equals(tiff)).toBe(true);
  });

  it("never gets an older file: the next one is -Edit-2", async () => {
    writeFileSync(path.join(shoot, "DSC_1-Edit.tif"), "layers");
    expect((await call({ editor: "Affinity", color_space: "sRGB" }))["file"]).toBe(path.join(shoot, "DSC_1-Edit-2.tif"));
    expect(readFileSync(path.join(shoot, "DSC_1-Edit.tif"), "utf8")).toBe("layers");
  });

  it("gets nothing when the TIFF has another color profile or bit depth than asked for", async () => {
    expect((await refused({ editor: "Affinity" })).message).toContain("not ProPhotoRGB");
    expect((await refused({ editor: "Affinity", color_space: "sRGB", bit_depth: 8 })).code).toBe("WRONG_FILE");
    expect(readdirSync(shoot)).toEqual(["DSC_1.NEF"]);
    expect(start).not.toHaveBeenCalled();
  });

  it("is not started when the import fails, and the error names the file; when it does not start, the photo is still told", async () => {
    start.mockRejectedValue(new Error("spawn EACCES"));
    expect(await call({ editor: "Affinity", color_space: "sRGB" })).toMatchObject({ status: "not_opened", uuid: "NEW", reason: expect.stringContaining("EACCES") });
    start.mockClear();
    plugin.handlers.set("import_photo", () => ({ ok: false as const, error: { code: "import_failed", message: "no", recoverable: false } }));
    const err = await refused({ editor: "Affinity", color_space: "sRGB" });
    expect(err.message).toContain("DSC_1-Edit-2.tif");
    expect(start).not.toHaveBeenCalled();
  });
});

describe("Photoshop", () => {
  it("gets a raw through Lightroom's own command, opened in Develop first", async () => {
    expect(await call({ editor: "photoshop" })).toMatchObject({ status: "sent", editor: "Photoshop", next: expect.stringContaining('"DSC_1-Edit"') });
    expect(sent("select_photo")).toEqual([{ uuid: "A", in_develop: true }]);
    expect(sent("edit_in_photoshop")).toEqual([{ photo_uuid: "A" }]);
    expect(start).not.toHaveBeenCalled();
  });

  it("is refused for a JPEG, and for settings Lightroom's command does not take", async () => {
    expect((await refused({ editor: "Photoshop", bit_depth: 16 })).code).toBe("BAD_ARGUMENTS");
    format = "JPG";
    expect((await refused({ editor: "Photoshop" })).code).toBe("NOT_RAW");
    expect(sent("select_photo")).toEqual([]);
  });

  it("on the user's list is a program like the others", async () => {
    editors = [{ name: "Photoshop", path: "C:\\Adobe\\Photoshop.exe", exists: true }];
    format = "JPG";
    expect(await call({ editor: "Photoshop", color_space: "sRGB" })).toMatchObject({ program: "C:\\Adobe\\Photoshop.exe" });
    expect(sent("edit_in_photoshop")).toEqual([]);
  });
});

describe("lr_export_photos color_space", () => {
  it("goes to Lightroom as a setting, and not at all for an original", async () => {
    const out = path.join(tmp, "out");
    await tools.exportPhotos({ uuids: ["A"], folder: out, format: "tiff", color_space: "AdobeRGB" });
    await tools.exportPhotos({ uuids: ["A"], folder: out, format: "original", color_space: "AdobeRGB" });
    expect(sent("export_photo").map((p) => p["settings"])).toEqual([{ LR_export_colorSpace: "AdobeRGB" }, undefined]);
  });
});

describe("startProgram", () => {
  it("passes the file as one argument, without a shell, and rejects when there is no such program", async () => {
    const out = path.join(tmp, "a & b $(x).txt");
    // Node runs the "file" it is given: a script whose name a shell would take apart.
    const odd = path.join(tmp, "odd & name $(x).mjs");
    writeFileSync(odd, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(out)}, String(process.argv.length));`);
    await startProgram(process.execPath, odd);
    await vi.waitFor(() => expect(existsSync(out) && readFileSync(out, "utf8")).toBe("2"), { timeout: 10_000 });
    await expect(startProgram(path.join(tmp, "none.exe"), odd)).rejects.toThrow(/ENOENT/);
  });
});
