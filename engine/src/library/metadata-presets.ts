// Lightroom's metadata preset files (GitHub issue #330). The SDK lists the presets (name -> id) and applies one, but gives
// neither what a preset holds nor a way to make one [handle: D:\Developer\LightRoom Classic Dev Kit\API Reference\modules\
// LrApplication.html metadataPresets, LrPhoto.html applyMetadataPreset], so the files are read here: "<name>.lrtemplate" under
// "Metadata Presets", beside the export presets. A preset the listing gives by id is the file whose value.uuid is that id;
// the file's own top-level `id` is another one [handle: docs\reports\phase11\BRACKETS-PRESETS.md "Files read before the run"].

import { randomUUID } from "node:crypto";
import path from "node:path";
import { clip } from "./export-preset-args.js";
import { MAX_TEMPLATES, presetFiles, presetRoots, readTemplate, type PresetRoot } from "./export-presets.js";
import type { LuaTable, LuaValue } from "./lrtemplate.js";
import { TEXT_FIELDS, type IptcText, type TextField } from "./metadata.js";

/** lr_set_iptc's fields by the name a preset file has for them [handle: docs\reports\phase11\BRACKETS-PRESETS.md "Observed": all fifteen written and read back on Lightroom 16.1]. */
const FILE_KEYS: Record<TextField, string> = {
  title: "com.adobe.title",
  caption: "com.adobe.caption",
  headline: "com.adobe.headline",
  creator: "com.adobe.creator",
  copyright: "com.adobe.copyright",
  sublocation: "com.adobe.location",
  city: "com.adobe.city",
  state: "com.adobe.state",
  country: "com.adobe.country",
  iso_country_code: "com.adobe.isoCountryCode",
  rights_usage_terms: "com.adobe.rightsUsageTerms",
  copyright_info_url: "com.adobe.copyrightInfoURL",
  creator_website: "com.adobe.creatorWorkWebsite",
  alt_text: "com.adobe.altTextAccessibility",
  extended_description: "com.adobe.extDescrAccessibility",
};

type Plain = string | number | boolean | null | { [key: string]: Plain };
/** `fields` by lr_set_iptc's names, `other_fields` by Lightroom's. One held as "" empties the photo's; one in neither is left alone [handle: docs\reports\phase11\BRACKETS-PRESETS.md "Observed"]. */
export type PresetFields = { fields: Partial<IptcText>; other_fields?: Record<string, Plain> };
export type PresetContent = PresetFields | { unreadable: string };
type Read = { file: string; dir: string; names: string[]; id?: string; content: PresetContent };
export type MetadataPresetFiles = { files: Read[]; notes: string[] };

const plain = (v: LuaValue): Plain => (v instanceof Map ? Object.fromEntries([...v].map(([k, x]) => [String(k), plain(x)])) : (v ?? null));

function fieldsOf(value: LuaTable): PresetFields {
  const fields: Partial<IptcText> = {};
  const other: Array<[string, Plain]> = [];
  for (const [key, v] of value) {
    if (key === "uuid" || v === undefined) continue;
    const tool = TEXT_FIELDS.find((f) => FILE_KEYS[f] === key);
    if (tool !== undefined && typeof v === "string") fields[tool] = v;
    else other.push([String(key), plain(v)]);
  }
  return { fields, ...(other.length > 0 ? { other_fields: Object.fromEntries(other) } : {}) };
}

export const metadataPresetRoots = (catalog: string | undefined, env?: NodeJS.ProcessEnv): PresetRoot[] => presetRoots("Metadata Presets", catalog, env);

export async function readMetadataPresets(roots: readonly PresetRoot[]): Promise<MetadataPresetFiles> {
  const notes: string[] = [];
  const files: Read[] = [];
  const found = [];
  for (const root of roots) found.push(...(await presetFiles(root, notes)));
  if (found.length > MAX_TEMPLATES) notes.push(`Only the first ${MAX_TEMPLATES} of ${found.length} metadata preset files were read.`);
  for (const f of found.slice(0, MAX_TEMPLATES)) {
    const file = path.join(f.dir, f.folder, f.file);
    const base = path.basename(f.file, path.extname(f.file));
    const t = await readTemplate(file);
    if ("reason" in t) {
      files.push({ file, dir: f.dir, names: [base], content: { unreadable: t.reason } });
      continue;
    }
    const value = t.template.get("value");
    const id = value instanceof Map ? value.get("uuid") : undefined;
    const names = [base, ...["title", "internalName"].map((k) => t.template.get(k)).filter((n) => typeof n === "string")];
    files.push({ file, dir: f.dir, names, ...(typeof id === "string" ? { id } : {}), content: value instanceof Map ? fieldsOf(value) : { unreadable: "The file holds no metadata fields where a metadata preset has them." } });
  }
  return { files, notes };
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** What the listed preset sets: by its id, which may also be the file's path. Never guessed from the name, which says only why a file could not be read. */
export function contentOf(all: MetadataPresetFiles, preset: { name: string; id: string }): PresetContent {
  const mine = all.files.filter((f) => (f.id !== undefined && same(f.id, preset.id)) || same(path.normalize(f.file), path.normalize(preset.id)));
  if (mine.length === 1) return mine[0]!.content;
  if (mine.length > 1) return { unreadable: `${mine.length} files have this preset's id: ${mine.map((f) => clip(path.basename(f.file))).join(", ")}.` };
  const broken = all.files.find((f) => "unreadable" in f.content && f.names.some((n) => same(n, preset.name)));
  return broken ? broken.content : { unreadable: "No preset file with this preset's id was found." };
}

/** Lua text in double quotes. Every byte beyond plain ASCII but UTF-8's own is escaped. */
const quoted = (s: string): string => `"${s.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\u0000-\u001f\u007f]/g, (c) => `\\${String(c.charCodeAt(0)).padStart(3, "0")}`)}"`;

/** A preset file as Lightroom writes one, holding only `fields`; `id` is what the listing will show. */
export function metadataPresetText(name: string, fields: Partial<IptcText>, id = randomUUID().toUpperCase(), fileId = randomUUID().toUpperCase()): { text: string; id: string } {
  const rows = TEXT_FIELDS.filter((f) => fields[f] !== undefined).map((f) => `\t\t["${FILE_KEYS[f]}"] = ${quoted(fields[f]!)},`);
  const text = ["s = {", `\tid = "${fileId}",`, `\tinternalName = ${quoted(name)},`, `\ttitle = ${quoted(name)},`, '\ttype = "Metadata",', "\tvalue = {", ...rows, `\t\tuuid = "${id}",`, "\t},", "\tversion = 0,", "}", ""].join("\n");
  return { text, id };
}
