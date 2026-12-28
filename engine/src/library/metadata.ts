// The catalog metadata tools (GitHub issues #111, #112, #139 gaps 2 and 4; plugin 0.22.0,
// plugin\LrC-AVG.lrplugin\Metadata.lua; the MCP side is mcp\tools-metadata.ts): lr_set_flag,
// lr_set_iptc and lr_get_metadata, and lr_search_photos' folder. What Lightroom took in spike S11 is
// in docs\reports\phase8.5\S11.md "Consequences".

import { win32 } from "node:path";

/** The plugin with set_flag, set_iptc, get_metadata and search_photos' folder. */
export const METADATA_PLUGIN = "0.22.0";

/**
 * Characters per title, caption or headline [inference: the figure, decision D4 of the plan,
 * Jim 2026-10-13 "Go with recommendations" [stated]]. What Lightroom keeps of a longer text is
 * [unverified]; the read-back catches a text it changed.
 */
export const MAX_TEXT = 2000;

/** The pick flag by name, as getRawMetadata("pickStatus") holds it [handle: S11.md "Pre-run findings"]. */
export const FLAGS = { pick: 1, none: 0, reject: -1 } as const;
export type FlagName = keyof typeof FLAGS;

/** A pickStatus value by name; a value outside 1, 0, -1 as it came. */
export function flagName(value: number): FlagName | number {
  const found = (Object.keys(FLAGS) as FlagName[]).find((name) => FLAGS[name] === value);
  return found ?? value;
}

/**
 * The text fields by tool name, each with the SDK metadata key the plugin reads and writes (Metadata.lua
 * TEXT_FIELDS and ACCESSIBILITY). Plugin 1.5.0 (issue #218 rows 3-4) added creator to alt_text, upstream's
 * set_metadata and set_location fields [upstream claim: Automaat/lightroom-mcp@1040453
 * plugin/LightroomMCP.lrplugin/HandlerMetadata.lua:359-365, 427-438]; the keys are on the SDK's LrPhoto page
 * [handle: D:\Developer\LightRoom Classic Dev Kit\API Reference\modules\LrPhoto.html, setRawMetadata]. These
 * are metadata keys, not Develop keys, so rule 03's params map does not hold them.
 */
export const TEXT_KEYS = {
  title: "title",
  caption: "caption",
  headline: "headline",
  creator: "creator",
  copyright: "copyright",
  sublocation: "location",
  city: "city",
  state: "stateProvince",
  country: "country",
  iso_country_code: "isoCountryCode",
  // Issue #309 group 1: a plugin without these three leaves them out of the read-back, which textNotTaken reports.
  rights_usage_terms: "rightsUsageTerms",
  copyright_info_url: "copyrightInfoUrl",
  creator_website: "creatorUrl",
  alt_text: "altTextAccessibility",
  extended_description: "extDescrAccessibility",
} as const;
export type TextField = keyof typeof TEXT_KEYS;
export const TEXT_FIELDS = Object.keys(TEXT_KEYS) as TextField[];
export type IptcText = Record<TextField, string>;
/** Written only from Lightroom Classic 13.2 (Needs.release in Metadata.lua). */
export const ACCESSIBILITY_FIELDS: readonly TextField[] = ["alt_text", "extended_description"];

/**
 * Issue #359: lr_set_iptc's further fields, kept apart from TEXT_KEYS: a metadata preset takes only those (metadata-presets.ts),
 * and an answer shows these only when they hold something. The keys are on the SDK's LrPhoto page, "(string)" each, under
 * setRawMetadata [handle: https://lrc.mcor.dev/modules/LrPhoto.html, read 2026-12-28]. `credit` is the panel's Credit Line,
 * which the page describes under `provider`, "Name of person who should be credited when this image is published".
 */
export const EXTENDED_KEYS = {
  creator_job_title: "creatorJobTitle",
  creator_address: "creatorAddress",
  creator_city: "creatorCity",
  creator_state: "creatorStateProvince",
  creator_postal_code: "creatorPostalCode",
  creator_country: "creatorCountry",
  creator_phone: "creatorPhone",
  creator_email: "creatorEmail",
  job_identifier: "jobIdentifier",
  instructions: "instructions",
  credit: "provider",
  source: "source",
  description_writer: "descriptionWriter",
  date_created: "dateCreated",
  event: "event",
  person_shown: "personShown",
  organization_shown: "nameOfOrgShown",
  organization_code: "codeOfOrgShown",
  scene_codes: "scene",
  subject_codes: "iptcSubjectCode",
  intellectual_genre: "intellectualGenre",
  model_release_status: "modelReleaseStatus",
  model_release_id: "modelReleaseID",
  property_release_status: "propertyReleaseStatus",
  property_release_id: "propertyReleaseID",
  model_age: "modelAge",
  minor_model_age: "minorModelAge",
  additional_model_info: "additionalModelInfo",
  copyright_status: "copyrightState",
} as const;
export type ExtendedField = keyof typeof EXTENDED_KEYS;
export const EXTENDED_FIELDS = Object.keys(EXTENDED_KEYS) as ExtendedField[];
/** copyright_status's values [handle: the LrPhoto page above, setRawMetadata copyrightState]. */
export const COPYRIGHT_STATES = ["unknown", "copyrighted", "public domain"] as const;

/** Every field lr_set_iptc writes, by tool name, with its SDK key. */
export const IPTC_KEYS = { ...TEXT_KEYS, ...EXTENDED_KEYS } as const;
export type IptcField = keyof typeof IPTC_KEYS;
export const IPTC_FIELDS = Object.keys(IPTC_KEYS) as IptcField[];
export type IptcFields = Record<IptcField, string>;

/** The plugin's fields (by SDK key) by tool name; a key the plugin did not send is left out. */
export function textFromWire(wire: Record<string, unknown>): Partial<IptcFields> {
  const out: Partial<IptcFields> = {};
  for (const f of IPTC_FIELDS) {
    const v = wire[IPTC_KEYS[f]];
    if (typeof v === "string") out[f] = v;
  }
  return out;
}

/** The fields to write, by SDK key. */
export function textToWire(want: Partial<IptcFields>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of IPTC_FIELDS) if (want[f] !== undefined) out[IPTC_KEYS[f]] = want[f];
  return out;
}

/** Whether two values of a field say the same: exactly, but for date_created as a time, since Lightroom gave a written time back with milliseconds [handle: docs\reports\phase11\METADATA-352-359.md, "Pre-run findings", probe P7]. */
export function sameIptc(field: IptcField, a: string | undefined, b: string | undefined): boolean {
  if (a === b || field !== "date_created" || !a || !b) return a === b;
  const plain = (s: string): string => s.replace(/\.0+(?=$|Z|[+-])/, "");
  return plain(a) === plain(b) || Date.parse(a) === Date.parse(b);
}

/** What a text read-back shows Lightroom did not take, or null; a field not read back at all counts as not taken. */
export function textNotTaken(after: Partial<IptcFields>, want: Partial<IptcFields>): string | null {
  const asked = IPTC_FIELDS.filter((f) => want[f] !== undefined);
  const off = asked.filter((f) => !sameIptc(f, after[f], want[f]));
  if (off.length === 0) return null;
  const rest = off.length < asked.length ? " The other fields given were written." : "";
  return `Lightroom read back ${off.map((f) => `${f} ${after[f] === undefined ? "(not read)" : JSON.stringify(after[f])}`).join(", ")}, not what was written.${rest}`;
}

/** The colour labels lr_set_color_label writes, as colorNameForLabel names them [handle: LrPhoto.html above, setRawMetadata colorNameForLabel]. */
export const COLOR_LABELS = ["red", "yellow", "green", "blue", "purple", "none"] as const;
export type ColorLabel = (typeof COLOR_LABELS)[number];

/**
 * Why there is no stack tool (issue #139 "Cross-cutting": say so, do not fail silently): the SDK
 * stacks a photo only as it is imported [handle: S11.md "Consequences"]. The menu path is
 * [inference: S11.md "Pre-run findings" names "Photo > Stacking"].
 */
export const NO_STACK_WRITE =
  "Lightroom's plugin SDK cannot stack photos that are already in the catalog, so no tool makes or breaks a stack: use Photo > Stacking in Lightroom.";

/** The open catalog as the tools name it; `path` is what lr_get_metadata's expect_catalog takes (issue #309). */
export const catalogRef = (file: string): { path: string; name: string } => ({ path: file, name: win32.basename(file, ".lrcat") });

/** Seconds from 1970-01-01 to 2001-01-01 GMT, where lastEditTime counts from [handle: LrPhoto.html above, getRawMetadata lastEditTime]. */
export const LR_EPOCH_SECONDS = Date.UTC(2001, 0, 1) / 1000;

/**
 * A photo's lastEditTime as an ISO 8601 UTC string, or null for none. 0 is none too: a photo just imported and never
 * edited reads 0 [handle: docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24, LrC 16.1, "2001-01-01T00:00:00.000Z"].
 */
export function lastEditTime(seconds: number | undefined): string | null {
  const at = new Date(((seconds || NaN) + LR_EPOCH_SECONDS) * 1000);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * A folder path with Windows separators and none trailing, a drive root kept as "D:\". Whether
 * getFolderByPath takes "/" or a path in other case is [unverified]: S11 passed it a path from
 * LrPathUtils.parent [handle: plugin\spikes\S11.lrplugin\S11Stack.lua:59-60].
 */
export function folderPath(path: string): string {
  const p = path.trim().replace(/\//g, "\\").replace(/\\+$/, "");
  return /^[A-Za-z]:$/.test(p) ? `${p}\\` : p;
}
