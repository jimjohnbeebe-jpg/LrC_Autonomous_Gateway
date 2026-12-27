// `npm run export-preset:check` (GitHub issue #351): does lr_export_photos with `preset` give files that hold what the
// preset says? Each preset is written into a temporary folder the engine is given as its preset root, and each file is
// measured. It asks nothing; it writes only to photos it imported (a GPS position and a copyright on one). The CLI
// (export-preset-check-cli.ts) makes the photos. Report: docs\reports\phase11\EXPORT-PRESETS-351.md.

import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Tools } from "../mcp/index.js";
import { hasPosition } from "./fix-steps.js";
import { call, step, type Json, type StepLog } from "./library-check.js";

export type PresetCheck = StepLog & { tools: Tools; raws: [string, string]; presetDir: string; outDir: string };
type Value = Record<string, string | number | boolean>;
type Made = { answer: Json; files: string[] };

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/** A .lrtemplate with these settings, written as `name` into the preset folder. */
export function writePreset(dir: string, name: string, value: Value): void {
  const rows = Object.entries(value).map(([k, v]) => `${k} = ${JSON.stringify(v)},`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${name}.lrtemplate`), `s = { title = ${JSON.stringify(name)}, type = "Export", value = { ${rows.join(" ")} } }`);
}

/** The description of an ICC profile (its "desc" tag, either form), or "". */
export function iccName(icc: Buffer | undefined): string {
  if (!icc || icc.length < 132) return "";
  for (let i = 0; i < icc.readUInt32BE(128); i++) {
    const entry = 132 + i * 12;
    if (icc.toString("latin1", entry, entry + 4) !== "desc") continue;
    const at = icc.readUInt32BE(entry + 4);
    if (icc.toString("latin1", at, at + 4) === "desc") return icc.toString("latin1", at + 12, at + 12 + icc.readUInt32BE(at + 8)).replace(/\0.*$/s, "");
    const [length, offset] = [icc.readUInt32BE(at + 20), icc.readUInt32BE(at + 24)];
    return Buffer.from(icc.subarray(at + offset, at + offset + length)).swap16().toString("utf16le");
  }
  return "";
}

/** What a file holds, as far as a preset can change it. */
async function measure(file: string) {
  const m = await sharp(file, { limitInputPixels: false }).metadata();
  const camera = [m.exif?.toString("latin1"), m.xmpAsString].some((t) => t?.includes("NIKON") === true);
  return { width: m.width, height: m.height, profile: iccName(m.icc), depth: m.depth, density: m.density, compression: m.compression, camera, bytes: statSync(file).size };
}

/** The mean difference of two renders of one photo, 0-255, on a common grid. */
async function difference(a: string, b: string): Promise<number> {
  const px = (f: string) => sharp(f).resize(800, 800, { fit: "fill", kernel: "nearest" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
  const [x, y] = await Promise.all([px(a), px(b)]);
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += Math.abs(x[i]! - y[i]!);
  return Math.round((sum / x.length) * 100) / 100;
}

/** How many places of a common grid differ by more than 32 of 255: what a drawn mark changes, however small. */
export async function changedPixels(a: string, b: string): Promise<number> {
  const px = (f: string) => sharp(f).resize(800, 800, { fit: "fill", kernel: "nearest" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
  const [x, y] = await Promise.all([px(a), px(b)]);
  let n = 0;
  for (let i = 0; i < x.length; i += 3) if (Math.max(...[0, 1, 2].map((k) => Math.abs(x[i + k]! - y[i + k]!))) > 32) n++;
  return n;
}

/** The export of `uuids` with a preset of these settings. */
async function make(c: PresetCheck, name: string, value: Value, more: Json = {}, uuids: string[] = [c.raws[0]]): Promise<Made> {
  writePreset(c.presetDir, name, { format: "JPEG", jpeg_quality: 0.9, ...value });
  const answer = await call(c.tools, "lr_export_photos", { uuids, preset: name, folder: path.join(c.outDir, name), ...more });
  return { answer, files: list(answer["exported"]).flatMap((e) => list(e["files"]).map((f) => String(f["file"]))) };
}

const long = (px: number): Value => ({ size_doConstrain: true, size_resizeType: "longEdge", size_maxWidth: px, size_maxHeight: px });
const one = async (m: Made) => (m.files[0] !== undefined ? measure(m.files[0]) : null);

async function names(c: PresetCheck): Promise<void> {
  await step(c, "names: custom text, sequence number from 7, image number and total, capital extension", async () => {
    const m = await make(c, "naming", { ...long(400), renamingTokensOn: true, tokenCustomString: "AVG", initialSequenceNumber: 7, extensionCase: "uppercase", tokens: "{{custom_token}}-{{naming_sequenceNumber_3Digits}}-{{naming_operationSequence_1Digit}}of{{naming_sequenceTotal_1Digit}}" }, {}, [...c.raws]);
    const got = m.files.map((f) => path.basename(f));
    return { checks: { "the two names": JSON.stringify(got) === JSON.stringify(["AVG-007-1of2.JPG", "AVG-008-2of2.JPG"]) }, detail: { got, answer: m.answer } };
  });
}

async function sizes(c: PresetCheck): Promise<void> {
  await step(c, "sizes: megapixels, short edge, long edge with unlike width and height, resolution", async () => {
    const mp = await one(await make(c, "megapixels", { size_doConstrain: true, size_resizeType: "megapixels", size_megapixels: 1, size_resolution: 300, size_resolutionUnits: "inch" }));
    const short = await one(await make(c, "short", { size_doConstrain: true, size_resizeType: "shortEdge", size_maxWidth: 400, size_maxHeight: 400 }));
    const unlike = await one(await make(c, "unlike", { size_doConstrain: true, size_resizeType: "longEdge", size_maxWidth: 100, size_maxHeight: 500 }));
    const pixels = (mp?.width ?? 0) * (mp?.height ?? 0);
    return {
      checks: { "about 1 megapixel": pixels > 900_000 && pixels < 1_100_000, "300 per inch": mp?.density === 300, "short edge 400": Math.min(short?.width ?? 0, short?.height ?? 0) === 400, "the long edge is the height's figure": Math.max(unlike?.width ?? 0, unlike?.height ?? 0) === 500 },
      detail: { mp, short, unlike },
    };
  });
}

async function colourAndDepth(c: PresetCheck): Promise<void> {
  await step(c, "colour space: the file's ICC profile", async () => {
    const seen: Json = {};
    for (const space of ["sRGB", "AdobeRGB", "ProPhotoRGB"]) seen[space] = (await one(await make(c, space, { ...long(400), export_colorSpace: space })))?.profile ?? null;
    return { checks: { sRGB: /srgb/i.test(String(seen["sRGB"])), "Adobe RGB": /adobe ?rgb/i.test(String(seen["AdobeRGB"])), ProPhoto: /prophoto/i.test(String(seen["ProPhotoRGB"])) }, detail: seen };
  });
  await step(c, "bit depth 16 and TIFF compression", async () => {
    const tiff = await one(await make(c, "tiff", { ...long(400), format: "TIFF", export_bitDepth: 16, tiff_compressionMethod: "compressionMethod_ZIP" }));
    const plain = await one(await make(c, "tiff-plain", { ...long(400), format: "TIFF", export_bitDepth: 16, tiff_compressionMethod: "compressionMethod_None" }));
    const png = await one(await make(c, "png", { ...long(400), format: "PNG", export_bitDepth: 16 }));
    return { checks: { "TIFF 16": tiff?.depth === "ushort", "PNG 16": png?.depth === "ushort", "ZIP is smaller than none": (tiff?.bytes ?? Infinity) < (plain?.bytes ?? 0) }, detail: { tiff, plain, png } };
  });
}

/** The built-in watermark draws the photo's copyright, so the copy is given one first. */
async function watermark(c: PresetCheck): Promise<void> {
  await step(c, "a watermark is drawn", async () => {
    const set = await call(c.tools, "lr_set_iptc", { uuids: [c.raws[0]], copyright: "AVG export preset check watermark" });
    const off = await make(c, "unmarked", long(800));
    const mark = await make(c, "watermark", { ...long(800), useWatermark: true, watermarking_id: "<simpleCopyrightWatermark>" });
    const changed = off.files[0] && mark.files[0] ? await changedPixels(off.files[0], mark.files[0]) : null;
    return { checks: { "the copyright is written": set["code"] === undefined, "the watermark changes the picture": (changed ?? 0) > 50 }, detail: { set, changed, mark: mark.answer } };
  });
}

async function picture(c: PresetCheck): Promise<void> {
  await step(c, "output sharpening on against off, and a file size limit", async () => {
    const off = await make(c, "soft", { ...long(800), outputSharpeningOn: false });
    const on = await make(c, "sharp", { ...long(800), outputSharpeningOn: true, outputSharpeningMedia: "glossy", outputSharpeningLevel: 3 });
    const limited = await one(await make(c, "limited", { ...long(800), jpeg_useLimitSize: true, jpeg_limitSize: 120 }));
    const sharpening = off.files[0] && on.files[0] ? await difference(off.files[0], on.files[0]) : null;
    return { checks: { "sharpening changes the pixels": (sharpening ?? 0) > 0.1, "at most 120 KB": (limited?.bytes ?? Infinity) <= 120 * 1024 }, detail: { sharpening, limited } };
  });
}

async function metadataAndPlace(c: PresetCheck): Promise<void> {
  await step(c, "metadata: copyright only against all", async () => {
    const all = await one(await make(c, "all", { ...long(400), embeddedMetadataOption: "all" }));
    const few = await one(await make(c, "copyright", { ...long(400), embeddedMetadataOption: "copyrightOnly" }));
    return { checks: { "all names the camera": all?.camera === true, "copyright only does not": few?.camera === false }, detail: { all, few } };
  });
  await step(c, "location: a preset that keeps it does not; remove_location false does", async () => {
    const gps = await call(c.tools, "lr_set_gps", { uuids: [c.raws[0]], position: { latitude: 47.6, longitude: -122.3 } });
    const value = { ...long(400), removeLocationMetadata: false };
    const preset = await make(c, "keeps", value);
    const told = await make(c, "keeps-told", value, { remove_location: false });
    const [a, b] = [preset.files[0] ? await hasPosition(preset.files[0]) : null, told.files[0] ? await hasPosition(told.files[0]) : null];
    return { checks: { "left out with the preset alone": a === false, "kept when the argument says so": b === true }, detail: { gps, preset: preset.answer, told: told.answer } };
  });
  await step(c, "the preset's own folder is used when no folder is given", async () => {
    const folder = path.join(c.outDir, "from-preset");
    writePreset(c.presetDir, "own-folder", { format: "JPEG", ...long(400), export_destinationType: "specificFolder", export_destinationPathPrefix: folder });
    const answer = await call(c.tools, "lr_export_photos", { uuids: [c.raws[0]], preset: "own-folder" });
    const files = list(answer["exported"]).flatMap((e) => list(e["files"]).map((f) => String(f["file"])));
    return { checks: { "one file, in that folder": files.length === 1 && path.dirname(files[0]!) === folder }, detail: answer };
  });
}

/** The first export says whether the loaded plugin takes a preset's settings; without that nothing else is run. */
export async function runPresetSteps(c: PresetCheck): Promise<void> {
  await step(c, "the loaded plugin takes a preset's settings", async () => {
    const m = await make(c, "first", { ...long(400), export_colorSpace: "AdobeRGB" });
    return { checks: { "one file placed": m.files.length === 1 }, detail: m.answer };
  });
  if (c.steps.at(-1)?.ok !== true) return;
  for (const group of [names, sizes, colourAndDepth, picture, watermark, metadataAndPlace]) await group(c);
}
