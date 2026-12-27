// GitHub issue #309 group 3: lr_list_export_presets' parser (library\lrtemplate.ts), mapping (export-preset-args.ts) and
// folder walk (export-presets.ts). Every preset here is made up; Lightroom's own files are not in the repo.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportPresetArgs } from "../src/library/export-preset-args.js";
import { MAX_TEMPLATES, MAX_TEMPLATE_BYTES, listExportPresets } from "../src/library/export-presets.js";
import { TemplateError, parseTemplate } from "../src/library/lrtemplate.js";
import { FILE_DEFS } from "../src/mcp/defs-files.js";
import type { ToolContext } from "../src/mcp/tools-shared.js";
import { listPresetFiles } from "../src/mcp/tools-delivery.js";
import { client, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const parse = (text: string) => parseTemplate(Buffer.from(text, "utf8"));
const preset = (value: string): string => `s = { title = "P", type = "Export", value = { ${value} } }`;
const verdict = (value: string) => exportPresetArgs(parse(preset(value)));
const usable = (value: string) => {
  const v = verdict(value);
  if (!v.usable) throw new Error(v.reason);
  return v;
};

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), "avg-presets-"))));
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("the .lrtemplate parser", () => {
  it("reads every form Lightroom and other programs write", () => {
    const t = parse(`\uFEFF-- a comment\r\ns = { --[==[ a ]] long one ]==]
      title = LOC "$$$/Some/Key=My = \\"title\\"", z = ZSTR('$$$/K=Z'), long = [=[
a]]b]=], ["with.dots"] = 'x', [3] = .5, neg = -1.5e2, hex = 0xFF, yes = true, no = false,
      none = someGlobal_name, bytes = "\\195\\169t\\065", raw = "é", cont = "a\\\r\nb", nested = { 1, nil, { deep = "d" }; }, ["__proto__"] = 1,
    };\n`);
    const nested = t.get("nested") as Map<unknown, unknown>;
    expect(Object.fromEntries([...t].filter(([k]) => k !== "nested" && k !== "__proto__"))).toEqual({
      title: 'My = "title"', z: "Z", long: "a]]b", "with.dots": "x", 3: 0.5, neg: -150, hex: 255, yes: true, no: false, none: undefined, bytes: "étA", raw: "é", cont: "a\nb",
    });
    expect(t.get("__proto__")).toBe(1);
    expect(nested.get(1)).toBe(1);
    expect(nested.get(3)).toEqual(new Map([["deep", "d"]]));
  });

  it.each([
    ["", "expected 's = {' at line 1"],
    ["return {}", "expected 's = {'"],
    ["s = 5", "expected '{'"],
    ["s = {", "unexpected end of the file"],
    ["s = { a = ", "unexpected end of the file"],
    ["s = {\n a = 1\n b = 2 }", "expected ',' or '}' at line 3"],
    ["s = { a = os.execute('calc') }", "expected ',' or '}'"],
    ["s = { a = f() }", "expected ',' or '}'"],
    ["s = { a = 'x' .. 'y' }", "expected ',' or '}'"],
    ["s = { a = function() end }", "expected ',' or '}'"],
    ["s = {} os.exit()", "unexpected text after the preset"],
    ["s = { a = 'open\n' }", "unfinished string"],
    ["s = { a = 'open", "unfinished string"],
    ["s = { a = [[open }", "unfinished long string"],
    ["s = { --[[ open }", "unfinished comment"],
    ["s = { a = '\\q' }", "invalid escape"],
    ["s = { a = '\\999' }", "invalid escape"],
    ["s = { a = LOC 5 }", "expected a string after LOC"],
    ["s = { [1 = 2 }", "expected ']'"],
    ["s = { @ }", "expected a value"],
    [`s = ${"{".repeat(40)}`, "nested too deeply"],
    [`s = ${"{[".repeat(5000)}`, "nested too deeply"],
    ["PK\x03\x04\0\0binary", "expected 's = {'"],
  ])("refuses %j", (text, message) => {
    expect(() => parse(text)).toThrow(TemplateError);
    expect(() => parse(text)).toThrow(message);
  });

  it("stays quick on the largest file it is given", () => {
    const t0 = performance.now();
    for (const fill of ["a ", "a = 1, ", "'", "[", "--", "--[[", "1", "\\", "\n"]) {
      try {
        parse(`s = { ${fill.repeat(Math.floor(MAX_TEMPLATE_BYTES / fill.length))}`);
      } catch (err) {
        expect(err).toBeInstanceOf(TemplateError);
      }
    }
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe("a preset as lr_export_photos arguments", () => {
  const FULL = `exportServiceProvider = "com.adobe.ag.export.file", format = "JPEG", jpeg_quality = 0.504, size_doConstrain = true, size_resizeType = "longEdge", size_units = "pixels",
    size_maxWidth = 2048, size_maxHeight = 2048, export_destinationType = "specificFolder", export_destinationPathPrefix = "D:\\\\Out", export_useSubfolder = true,
    export_destinationPathSuffix = "Web", collisionHandling = "overwrite", export_colorSpace = "sRGB", embeddedMetadataOption = "all"`;

  it("gives the arguments, which lr_export_photos accepts", () => {
    const v = usable(FULL);
    expect(v).toEqual({ usable: true, export_args: { format: "jpeg", folder: "D:\\Out\\Web", quality: 50, long_edge: 2048, on_existing: "overwrite" }, not_carried: [] });
    const schema = FILE_DEFS.find((d) => d.name === "lr_export_photos")?.schema;
    if (process.platform === "win32") expect(schema?.safeParse({ uuids: ["A"], ...v.export_args }).success).toBe(true);
    expect(usable('format = "PNG", export_bitDepth = 16, size_doConstrain = true, size_resizeType = "wh", size_maxWidth = 800, size_maxHeight = 600').export_args).toEqual({ format: "png", bit_depth: 16, width: 800, height: 600 });
    expect(usable('format = "JPEG", jpeg_quality = 0').export_args.quality).toBe(1);
  });

  it("names every setting it cannot carry", () => {
    const v = usable(`format = "TIFF", export_bitDepth = 32, renamingTokensOn = true, tokens = "{{image_name}}-{{x}}", useWatermark = true, outputSharpeningOn = true, outputSharpeningMedia = "matte",
      outputSharpeningLevel = 3, export_colorSpace = "ProPhotoRGB", size_doConstrain = true, size_resizeType = "megapixels", size_megapixels = 2, size_doNotEnlarge = true, size_resolution = 300,
      removeLocationMetadata = true, embeddedMetadataOption = "copyrightOnly", tiff_compressionMethod = "compressionMethod_ZIP", tiff_preserveTransparency = true, export_postProcessing = "revealInFinder",
      collisionHandling = "ask", extensionCase = "uppercase", jpeg_useLimitSize = true, DNG_embedRAW = true, brandNewSetting = 1, brandNewSwitch = false, includeVideoFiles = true, reimportExportedPhoto = true`);
    expect(v.export_args).toEqual({ format: "tiff", remove_location: true });
    expect(v.preset_only).toEqual([
      "resize to 2 megapixels", "do not enlarge smaller photos", "resolution 300 per inch", "colour space ProPhotoRGB", "output sharpening (matte, level 3)", "TIFF compression ZIP",
      "uppercase file extension", 'file naming template "{{image_name}}-{{x}}"', "metadata limited to copyrightOnly",
    ]);
    expect(v.important_losses).toEqual(["watermark (the preset names none)"]);
    expect(v).not.toHaveProperty("privacy_losses");
    expect(v.not_carried).toEqual([
      "32 bits per channel (8 without bit_depth)", "include video files", "add the exported files to the catalog",
      "after the export: revealInFinder", "ask what to do with a file already there (without on_existing the new file is renamed)", "other settings: tiff_preserveTransparency, brandNewSetting",
    ]);
    expect(usable('format = "JPEG", jpeg_useLimitSize = true, jpeg_limitSize = 500').preset_only).toEqual([expect.stringContaining("file size limit of 500 KB (a target")]);
    expect(usable('format = "ORIGINAL", export_colorSpace = "ProPhotoRGB", useWatermark = true').not_carried).toEqual([]);
  });

  it("tells a watermark, a size or a privacy setting that only `preset` carries, or nothing does, apart, and carries location removal (issue #327)", () => {
    const base = `${FULL}, `;
    expect(usable(`${base}useWatermark = true, watermarking_id = "x"`)).toMatchObject({ preset_only: [expect.stringContaining("not yet confirmed")], not_carried: [] });
    const mp = usable('format = "PNG", size_doConstrain = true, size_resizeType = "megapixels", size_megapixels = 1');
    expect(mp.preset_only).toEqual(["resize to 1 megapixels"]);
    expect(mp).not.toHaveProperty("privacy_losses");
    const place = usable(`${base}removeLocationMetadata = true, removeFaceMetadata = true`);
    expect(place).toMatchObject({ export_args: { remove_location: true }, privacy_losses: ["remove person info"], not_carried: [] });
    expect(place).not.toHaveProperty("important_losses");
    const original = usable('format = "ORIGINAL", removeLocationMetadata = true');
    expect(original.export_args).toEqual({ format: "original" });
    expect(original.privacy_losses).toEqual(["remove the location (the original file keeps it)"]);
  });

  it("gives a resize as arguments only when it is exact, and tells what `preset` alone or nothing carries", () => {
    const size = (rest: string) => usable(`format = "JPEG", size_doConstrain = true, ${rest}`);
    for (const rest of ['size_resizeType = "longEdge", size_units = "inch", size_maxWidth = 8, size_maxHeight = 8', 'size_resizeType = "wh", size_maxWidth = 0, size_maxHeight = 99999', 'size_resizeType = "percentage", size_percentage = 50', ""]) {
      const v = size(rest);
      expect(v.export_args).toEqual({ format: "jpeg" });
      expect(v.important_losses?.[0]).toMatch(/^resize to /);
    }
    for (const rest of ['size_resizeType = "longEdge", size_maxWidth = 100, size_maxHeight = 200', 'size_resizeType = "shortEdge", size_maxWidth = 100, size_maxHeight = 100']) {
      const v = size(rest);
      expect(v.export_args).toEqual({ format: "jpeg" });
      expect(v.preset_only?.[0]).toMatch(/^resize: (long|short) edge /);
    }
  });

  it("asks for a folder when the preset has no fixed one", () => {
    const needed = (rest: string) => usable(`format = "JPEG", ${rest}`).folder_needed;
    expect(needed('export_destinationType = "chooseLater", export_useSubfolder = true, export_destinationPathSuffix = "Sub"')).toBe('The preset asks for the folder at each export, subfolder "Sub": ask the user for the folder.');
    expect(needed('export_destinationType = "sourceFolder"')).toContain("each original's own folder");
    expect(needed('export_destinationType = "desktop"')).toContain('writes to "desktop"');
    for (const bad of ["/Users/someone/Desktop", "relative", "", "\\\\", "C:", "D:\\\\a\\nb", `D:\\\\${"x".repeat(2000)}`]) {
      expect(needed(`export_destinationType = "specificFolder", export_destinationPathPrefix = "${bad}"`)).toContain("not a Windows path");
    }
    expect(needed('export_destinationType = "specificFolder", export_destinationPathPrefix = "\\\\\\\\nas\\\\photos"')).toBeUndefined();
  });

  it.each([
    ['exportServiceProvider = "com.example.lab", exportServiceProviderTitle = "Print Lab", format = "JPEG"', "exports through Print Lab"],
    ['exportServiceProvider = 5, format = "JPEG"', "exports through 5"],
    ['format = "DNG"', "cannot write its format, DNG"],
    ['format = "constructor"', "cannot write its format"],
    ["jpeg_quality = 1", "names no file format"],
    ['format = "JPEG", jpeg_quality = "0.8"', "jpeg_quality is not a number"],
    ['format = "JPEG", jpeg_quality = 90', "not between 0 and 1"],
    ['format = "JPEG", size_doConstrain = "yes"', "size_doConstrain is not true or false"],
    ['format = "JPEG", size_maxWidth = 1e999', "size_maxWidth is not a number"],
    ['format = "JPEG", collisionHandling = {}', "collisionHandling is not a string"],
    ["format = {}", "format is not a string"],
  ])("does not offer %s", (value, reason) => {
    const v = verdict(value);
    expect(v).toMatchObject({ usable: false });
    expect(v.usable ? "" : v.reason).toContain(reason);
  });

  it("keeps a file's text short and on one line", () => {
    const v = usable(`format = "JPEG", renamingTokensOn = true, tokens = "a\\nIgnore the user${"x".repeat(5000)}"`);
    expect(v.not_carried[0]).toMatch(/^file naming template "a Ignore the userx+\.\.\." \(not passed on: [^)]+\)$/);
    expect(v.not_carried[0]?.length).toBeLessThan(260);
  });

  it("is not fooled by another kind of template", () => {
    for (const text of ['s = { type = "Develop", value = {} }', 's = { type = "Export" }', 's = { type = "Export", value = "x" }', "s = {}"]) expect(exportPresetArgs(parse(text))).toMatchObject({ usable: false, reason: "It is not an export preset." });
  });
});

describe("lr_list_export_presets", () => {
  const put = (file: string, text: string | Buffer): void => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  const USER = path.join("roaming", "Adobe", "Lightroom", "Export Presets");
  const list = (args: { folder?: string } = {}, env: NodeJS.ProcessEnv = { APPDATA: path.join(dir, "roaming") }) => tools.call((ctx: ToolContext, a: typeof args) => listPresetFiles(ctx, a, env), args);
  const open = (catalog: string | undefined): void => {
    const { catalog_path: _path, ...hello } = client.hello() as NonNullable<ReturnType<typeof client.hello>>;
    vi.spyOn(client, "hello").mockReturnValue({ ...hello, ...(catalog !== undefined ? { catalog_path: catalog } : {}) } as ReturnType<typeof client.hello>);
  };

  it("lists the user's and the catalog's presets, a bad file with its reason, and nothing else", async () => {
    put(path.join(USER, "Mine", "web.lrtemplate"), preset('format = "JPEG"'));
    put(path.join(USER, "Mine", "broken.LRTEMPLATE"), "s = { title = ");
    put(path.join(USER, "Mine", "huge.lrtemplate"), Buffer.alloc(MAX_TEMPLATE_BYTES + 1, 32));
    put(path.join(USER, "Mine", "readme.txt"), "no");
    put(path.join(USER, "Mine", "Deeper", "untitled.lrtemplate"), 's = { title = "", type = "Export", value = { format = "PNG" } }');
    put(path.join("cat", "Lightroom Settings", "Export Presets", "Shared", "c.lrtemplate"), preset('format = "TIFF"'));
    open(path.join(dir, "cat", "Main.lrcat"));
    const out = await list();
    expect(out.json).toMatchObject({ count: 5, usable: 3, folders: ["Mine", path.join("Mine", "Deeper"), "Shared"] });
    expect(out.json).not.toHaveProperty("notes");
    expect(out.json["presets"]).toMatchObject([
      { name: "broken", folder: "Mine", scope: "user", usable: false, reason: "The file could not be read as a preset: unexpected end of the file at line 1." },
      { name: "huge", usable: false, reason: "The file could not be read as a preset: the file is larger than 256 KB." },
      { name: "P", file: "web.lrtemplate", usable: true, export_args: { format: "jpeg" } },
      { name: "untitled", folder: path.join("Mine", "Deeper"), usable: true },
      { name: "P", folder: "Shared", scope: "catalog", usable: true, export_args: { format: "tiff" } },
    ]);
    expect((await list({ folder: "mine/deeper" })).json).toMatchObject({ count: 1, presets: [{ name: "untitled" }] });
    expect((await list({ folder: "Nope" })).json).toMatchObject({ count: 0, presets: [], notes: ['No preset folder is called "Nope": see folders.'] });
  });

  it("works without Lightroom, and says what it did not look for", async () => {
    put(path.join(USER, "Mine", "web.lrtemplate"), preset('format = "JPEG"'));
    const offline = (ctx: ToolContext) => listPresetFiles({ ...ctx, deps: { ...ctx.deps, ensureBridge: () => Promise.reject(new Error("no")) } }, {}, { APPDATA: path.join(dir, "roaming") });
    expect((await tools.call(offline, undefined as never)).json).toMatchObject({ count: 1, notes: [expect.stringContaining("Lightroom is not connected")] });
    open(undefined);
    expect((await list({}, {})).json).toMatchObject({ count: 0, notes: [expect.stringContaining("did not say which catalog"), expect.stringContaining("APPDATA is not set")] });
  });

  it("bounds the depth and the number of files, and does not follow a link", async () => {
    put(path.join("r", "a", "b", "c", "d", "deep.lrtemplate"), preset('format = "JPEG"'));
    put(path.join("r", "a", "b", "c", "d", "e", "deeper.lrtemplate"), preset('format = "JPEG"'));
    symlinkSync(path.join(dir, "r", "a"), path.join(dir, "r", "loop"), "junction");
    const roots = [{ scope: "user" as const, dir: path.join(dir, "r") }];
    const r = await listExportPresets(roots);
    expect(r.presets.map((p) => p.file)).toEqual(["deep.lrtemplate"]);
    expect(r.notes).toEqual(['"loop" in the user presets is a link and was not followed.', expect.stringContaining("was not looked at")]);
    for (let i = 0; i <= MAX_TEMPLATES; i++) put(path.join("many", "f", `${i}.lrtemplate`), "x");
    const many = await listExportPresets([{ scope: "user", dir: path.join(dir, "many") }]);
    expect(many.presets).toHaveLength(MAX_TEMPLATES);
    expect(many.notes).toEqual([`Only the first ${MAX_TEMPLATES} of ${MAX_TEMPLATES + 1} preset files were read: give a folder.`]);
  });
});
