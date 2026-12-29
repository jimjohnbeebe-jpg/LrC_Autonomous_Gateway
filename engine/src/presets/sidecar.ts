// What an .xmp sidecar says, and how that differs from the catalog (GitHub issue #399). Develop settings are compared key by
// key with a getDevelopSettings() table: the catalog's value gives the type to read the file's text as, and a number is
// equal when it rounds to what the file has. No SDK key is named here (rule 03): they come from the table and the map.
// What cannot be compared is named in `not_compared`, never passed over as equal.

import {
  AS_SHOT_WHITE_BALANCE,
  CAMERA_PROFILE_KEY,
  LOAD_WATCH,
  LOOK_KEY,
  MASK_TABLE_KEY,
  NO_CROP,
  TONE_CURVE_NAME_KEY,
  WHITE_BALANCE_KEY,
  cropKeys,
  lightroomLabel,
  sdkKeysOf,
  type ParamMap,
  type SdkSettings,
} from "../params/index.js";
import { parseSidecar } from "./sidecar-xml.js";
import { altText, child, type XmlNode } from "./xmp-parse.js";

export type SidecarProps = ReadonlyMap<string, string | XmlNode>;
export type Difference = { setting: string; label?: string; in_file: unknown; in_catalog: unknown };
export type DevelopComparison = {
  /** "same_where_both_have_it": no difference, but one side has settings the other does not (only_in_catalog, only_in_file). */
  verdict: "same" | "same_where_both_have_it" | "different" | "no_develop_settings_in_file";
  differences: Difference[];
  only_in_catalog: Array<{ setting: string; label?: string; in_catalog: unknown }>;
  /** Settings LrC-AVG knows that the file changes and Lightroom does not report, such as one newer than this Lightroom. */
  only_in_file: Array<{ setting: string; label?: string; in_file: unknown }>;
  not_compared: Array<{ setting: string; reason: string }>;
};
export type FileMetadata = { rating: number | null; label: string | null; title: string | null; caption: string | null; headline: string | null; keywords: string[] };

const CRS = "crs:";
const LINEAR = [0, 0, 255, 255];
const NUMBER = /^[+-]?(\d+(?:\.(\d+))?|\.(\d+))$/;

/** Every property of the packet, from attributes and elements alike, of all its descriptions. Throws on a file that is no XMP. */
export function sidecarProps(text: string): SidecarProps {
  const root = parseSidecar(text);
  const rdf = root.name === "rdf:RDF" ? root : child(root, "rdf:RDF");
  if (!rdf) throw new Error("XMP: no rdf:RDF");
  const props = new Map<string, string | XmlNode>();
  for (const d of rdf.children.filter((c) => c.name === "rdf:Description")) {
    for (const [k, v] of d.attrs) if (!k.startsWith("rdf:")) props.set(k, v);
    for (const c of d.children) props.set(c.name, c.children.length === 0 ? c.text : c);
  }
  return props;
}

const textOf = (v: string | XmlNode | undefined): string | null => (typeof v === "string" && v !== "" ? v : null);
const nodeOf = (v: string | XmlNode | undefined): XmlNode | undefined => (typeof v === "object" ? v : undefined);
/** The entries of an rdf:Seq or rdf:Bag, null when the property is not such a list. */
function items(v: string | XmlNode | undefined): string[] | null {
  const list = nodeOf(v)?.children.find((c) => c.name === "rdf:Seq" || c.name === "rdf:Bag");
  return list ? list.children.filter((c) => c.name === "rdf:li").map((c) => c.text) : null;
}
/** Lightroom's entry for "none": Point Color without a swatch is one entry of nineteen times -1 [handle: docs\reports\phase11\SIDECAR-399.md "Observed"]. */
const PLACEHOLDER = /^-1(\.0+)?(\s*,\s*-1(\.0+)?)+$/;
/** How many entries a list has, a placeholder not counted; 0 for none. */
const count = (v: string | XmlNode | undefined): number => items(v)?.filter((i) => !PLACEHOLDER.test(i.trim())).length ?? 0;
/** "0, 0" "255, 255" as [0, 0, 255, 255]; null when it is no curve. */
function points(v: string | XmlNode | undefined): number[] | null {
  const flat = items(v)?.flatMap((p) => p.split(",").map((n) => (NUMBER.test(n.trim()) ? Number(n) : NaN)));
  return flat !== undefined && flat.length % 2 === 0 && !flat.some(Number.isNaN) ? flat : null;
}
const flag = (v: string | null): boolean | null => (v === null ? null : /^(true|1)$/i.test(v) ? true : /^(false|0)$/i.test(v) ? false : null);
const numberOf = (v: string | null): number | null => (v === null ? null : NUMBER.test(v) ? Number(v) : flag(v) === null ? null : Number(flag(v)));
/** The catalog's number is what the file says, at the decimals the file has. */
function rounds(text: string, value: number): boolean {
  const m = NUMBER.exec(text);
  return m ? Math.abs(Number(text) - value) <= 0.5 * 10 ** -(m[2] ?? m[3] ?? "").length + 1e-9 : numberOf(text) === value;
}

/** A struct's field (a Look's Name), written as an attribute or an element, with or without its rdf:Description. */
function field(node: XmlNode | undefined, name: string): string | null {
  const at = node && (child(node, "rdf:Description") ?? node);
  return at?.attrs.get(name) ?? child(at ?? { name: "", attrs: new Map(), children: [], text: "" }, name)?.text ?? null;
}

/** The names the user knows for the SDK keys, both forms of a curve's key included. */
function namesByKey(map: ParamMap): ReadonlyMap<string, string> {
  return new Map([true, false].flatMap((hdr) => map.names().flatMap((n) => (n === "camera_profile" ? [] : sdkKeysOf(map, n, "raw", hdr).map((k) => [k, n] as const)))));
}
const named = (names: ReadonlyMap<string, string>, key: string): { setting: string; label?: string } => {
  const name = names.get(key);
  return name === undefined ? { setting: key } : { setting: name, label: lightroomLabel(name) };
};

const isEmpty = (v: unknown): boolean => v === undefined || v === null || (typeof v === "object" && Object.keys(v).length === 0);
const isNumbers = (v: unknown): v is number[] => Array.isArray(v) && v.length > 0 && v.every((n) => typeof n === "number");
/** A value that changes nothing, which a file may leave out without a word. */
const isNeutral = (key: string, v: unknown): boolean => isEmpty(v) || v === 0 || v === false || v === "" || NO_CROP[key] === v || (Array.isArray(v) && v.length === LINEAR.length && v.every((n, i) => n === LINEAR[i]));

type Verdict = { same: boolean; in_file: unknown } | { why: string };
/** One key of the catalog against the file's text for it. */
function compared(value: unknown, prop: string | XmlNode): Verdict {
  if (isNumbers(value)) {
    const curve = points(prop);
    return curve ? { same: curve.length === value.length && curve.every((n, i) => Math.abs(n - (value[i] as number)) < 0.5), in_file: curve } : { why: "the file's list could not be read as numbers" };
  }
  if (typeof value === "object" && value !== null) {
    const n = count(prop);
    const inside = isEmpty(value);
    return (n === 0) === inside ? (inside ? { same: true, in_file: [] } : { why: "both have it; its parts are not compared" }) : { same: false, in_file: n === 0 ? "none" : `${n} entries` };
  }
  if (typeof prop !== "string") return { why: "the file holds a list or group here" };
  if (typeof value === "number") return numberOf(prop) === null ? { why: `the file says "${prop.slice(0, 40)}", which is no number` } : { same: rounds(prop, value), in_file: numberOf(prop) };
  if (typeof value === "boolean") return flag(prop) === null ? { why: `the file says "${prop.slice(0, 40)}"` } : { same: flag(prop) === value, in_file: flag(prop) };
  return { same: prop === value, in_file: prop };
}

type LookId = { uuid: string | null; name: string | null; amount: number };
/** A Look's id, name and strength; the strength is 1 where it is not written [inference: the pinned fresh NEF's Look has none]. */
const lookOf = (get: (k: "UUID" | "Name" | "Amount") => unknown): LookId => {
  const [uuid, name, amount] = [get("UUID"), get("Name"), get("Amount")];
  return { uuid: typeof uuid === "string" ? uuid : null, name: typeof name === "string" ? name : null, amount: typeof amount === "number" ? amount : (numberOf(typeof amount === "string" ? amount : null) ?? 1) };
};

/** The Adobe or creative profile (Look), by its id and strength, and the masks, which are groups of their own. */
function groups(props: SidecarProps, sdk: SdkSettings, hasAcr: boolean, out: DevelopComparison): void {
  const node = nodeOf(props.get(CRS + LOOK_KEY));
  const file = lookOf((k) => field(node, CRS + k));
  const catalog = lookOf((k) => (isEmpty(sdk[LOOK_KEY]) ? null : (sdk[LOOK_KEY] as Record<string, unknown>)[k]));
  const sameLook = file.uuid !== null && catalog.uuid !== null ? file.uuid === catalog.uuid : (file.name ?? file.uuid) === (catalog.name ?? catalog.uuid);
  if (!sameLook) out.differences.push({ setting: "profile_look", label: lightroomLabel("camera_profile"), in_file: file.name ?? file.uuid, in_catalog: catalog.name ?? catalog.uuid });
  else if (Math.abs(file.amount - catalog.amount) > 0.005) out.differences.push({ setting: "profile_amount", label: "Profile Amount", in_file: file.amount, in_catalog: catalog.amount });
  else if ((file.name !== null || file.uuid !== null) && (file.uuid === null || catalog.uuid === null)) out.not_compared.push({ setting: "profile_look", reason: "one side gives no id for the profile, so only its name and amount were compared" });

  const table = sdk[MASK_TABLE_KEY];
  const [inFile, inCatalog] = [count(props.get(CRS + MASK_TABLE_KEY)), isEmpty(table) ? 0 : Object.keys(table as object).length];
  const counts = `${inFile} in the .xmp, ${inCatalog} in the catalog`;
  if (hasAcr && (inFile > 0 || inCatalog > 0)) out.not_compared.push({ setting: "masks", reason: `${counts}; the .acr beside it can hold mask data too, and is not read` });
  else if (inFile !== inCatalog) out.differences.push({ setting: "masks", in_file: inFile, in_catalog: inCatalog });
  else if (inFile > 0) out.not_compared.push({ setting: "masks", reason: `${counts}; what each mask does is not compared` });
}

/** What Lightroom's own files carry beside the settings: versions, digests and tables [handle: engine\tests\fixtures\presets\reference-2.lrc15.xmp; RawFileName: docs\reports\phase11\SIDECAR-399.md "Observed"]. */
const BOOKKEEPING = /^(Version|CompatibleVersion|HasSettings|AllowFilters|CameraProfileDigest|RawFileName|Table_[0-9A-F]+)$/;

/** What the file changes and the catalog's table does not have: never passed over, as it may be an edit (Greptile, PR #476). */
function fileOnly(props: SidecarProps, inCatalog: (key: string) => boolean, names: ReadonlyMap<string, string>, out: DevelopComparison): void {
  const others: string[] = [];
  for (const [name, prop] of props) {
    const key = name.slice(CRS.length);
    if (!name.startsWith(CRS) || BOOKKEEPING.test(key) || inCatalog(key)) continue;
    const value = typeof prop === "string" ? (numberOf(prop) ?? prop) : (points(prop) ?? (count(prop) === 0 && items(prop) !== null ? "" : "a list or group"));
    if (isNeutral(key, value) || value === "False") continue;
    if (names.has(key)) out.only_in_file.push({ ...named(names, key), in_file: value });
    else others.push(key);
  }
  if (others.length > 0) out.not_compared.push({ setting: "other", reason: `only the file has these, and what they do is not known here: ${others.sort().slice(0, 40).join(", ")}${others.length > 40 ? ", ..." : ""}` });
}

/** The file's Develop settings against `sdk`, the catalog's own table. */
export function compareDevelop(map: ParamMap, props: SidecarProps, sdk: SdkSettings, hasAcr: boolean): DevelopComparison {
  const out: DevelopComparison = { verdict: "same", differences: [], only_in_catalog: [], only_in_file: [], not_compared: [] };
  const names = namesByKey(map);
  if (![...names.keys()].some((k) => props.has(CRS + k))) return { ...out, verdict: "no_develop_settings_in_file" };
  // As shot on both sides: the numbers are the camera's, and Lightroom gives none for a photo just imported (params\fingerprint.ts).
  const asShot = sdk[WHITE_BALANCE_KEY] === AS_SHOT_WHITE_BALANCE && props.get(CRS + WHITE_BALANCE_KEY) === AS_SHOT_WHITE_BALANCE;
  // The curve's name is left out, as the curve itself is compared: after a write through the plug-in Lightroom goes on saying
  // "Linear", and its own export of that photo says "Custom" [handle: docs\reports\phase11\SIDECAR-399.md "Observed"].
  const skipped = new Set([LOOK_KEY, MASK_TABLE_KEY, TONE_CURVE_NAME_KEY, ...(asShot ? ["temperature", "tint"].map((n) => map.sdkKey(n)) : [])]);
  // Lightroom's "no value" counts as absent (params\map.ts LR_UNSET).
  const has = (key: string): boolean => skipped.has(key) || (key in sdk && sdk[key] !== LOAD_WATCH.unset);
  for (const [key, value] of Object.entries(sdk).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (skipped.has(key) || !has(key)) continue;
    const prop = props.get(CRS + key);
    if (prop === undefined) {
      if (names.has(key) && !isNeutral(key, value)) out.only_in_catalog.push({ ...named(names, key), in_catalog: value });
      continue;
    }
    const r = compared(value, prop);
    if ("why" in r) out.not_compared.push({ setting: named(names, key).setting, reason: r.why });
    else if (!r.same) out.differences.push({ ...named(names, key), in_file: r.in_file, in_catalog: typeof value === "object" && !isNumbers(value) ? (isEmpty(value) ? "none" : "present") : value });
  }
  fileOnly(props, has, names, out);
  groups(props, sdk, hasAcr, out);
  return { ...out, verdict: out.differences.length > 0 ? "different" : out.only_in_catalog.length + out.only_in_file.length > 0 ? "same_where_both_have_it" : "same" };
}

/** The Develop settings a file holds, by canonical name, the neutral ones left out; null when it holds none. */
export function developInFile(map: ParamMap, props: SidecarProps): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  let any = false;
  for (const [key, name] of namesByKey(map)) {
    const prop = props.get(CRS + key);
    if (prop === undefined) continue;
    any = true;
    const kind = map.spec(name)?.kind;
    const value = kind === "curve" ? points(prop) : kind === "boolean" ? flag(textOf(prop)) : numberOf(textOf(prop));
    if (value !== null && !isNeutral(key, value)) out[name] = value;
  }
  if (!any) return null;
  const look = nodeOf(props.get(CRS + LOOK_KEY));
  const crop = cropKeys(Object.fromEntries(Object.keys(NO_CROP).map((k) => [k, numberOf(textOf(props.get(CRS + k))) ?? NO_CROP[k]])));
  return {
    ...out,
    profile: field(look, "crs:Name") ?? textOf(props.get(CRS + CAMERA_PROFILE_KEY)),
    white_balance: textOf(props.get(CRS + WHITE_BALANCE_KEY)),
    cropped: Object.entries(crop).some(([k, v]) => v !== NO_CROP[k]),
    masks: count(props.get(CRS + MASK_TABLE_KEY)),
  };
}

const plain = (v: string | XmlNode | undefined): string | null => textOf(v) ?? altText(nodeOf(v));

export function metadataInFile(props: SidecarProps): FileMetadata {
  return {
    rating: numberOf(textOf(props.get("xmp:Rating"))),
    label: plain(props.get("xmp:Label")),
    title: plain(props.get("dc:title")),
    caption: plain(props.get("dc:description")),
    headline: plain(props.get("photoshop:Headline")),
    keywords: items(props.get("dc:subject")) ?? [],
  };
}

const LABELS = ["red", "yellow", "green", "blue", "purple"];
const lines = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "");

/** Rating, label, texts and keywords of the file against lr_get_metadata's answer; `separator`: between the levels of its keyword paths. */
export function compareMetadata(file: FileMetadata, catalog: Readonly<Record<string, unknown>>, separator: string): { differences: Array<{ field: string; in_file: unknown; in_catalog: unknown }>; not_compared: Array<{ field: string; reason: string }> } {
  const differences: Array<{ field: string; in_file: unknown; in_catalog: unknown }> = [];
  const not_compared: Array<{ field: string; reason: string }> = [];
  if ((file.rating ?? 0) !== (catalog["rating"] ?? 0)) differences.push({ field: "rating", in_file: file.rating, in_catalog: catalog["rating"] ?? 0 });
  const [a, b] = [(file.label ?? "").toLowerCase(), lines(catalog["label"]).toLowerCase().replace(/^none$/, "")];
  if (a !== b && a !== "" && !LABELS.includes(a)) not_compared.push({ field: "label", reason: `the file's label is the word "${file.label}"; the catalog gives the color only (${b === "" ? "none" : b})` });
  else if (a !== b) differences.push({ field: "label", in_file: file.label, in_catalog: b === "" ? null : b });
  for (const k of ["title", "caption", "headline"] as const) if (lines(file[k]) !== lines(catalog[k])) differences.push({ field: k, in_file: file[k], in_catalog: catalog[k] ?? null });
  const paths = Array.isArray(catalog["keywords"]) ? (catalog["keywords"] as string[]) : [];
  const words = (list: string[]): Map<string, string> => new Map(list.map((w) => [w.toLowerCase(), w]));
  const [inFile, inCatalog] = [words(file.keywords), words(paths.map((p) => p.split(separator).pop() as string))];
  // The words above a keyword may be written into the file too (Include on Export, "Export Containing Keywords") [inference]: not a difference.
  const above = words(paths.flatMap((p) => p.split(separator)));
  const [extra, missing] = [[...inFile].filter(([k]) => !above.has(k)).map(([, w]) => w), [...inCatalog].filter(([k]) => !inFile.has(k)).map(([, w]) => w)];
  if (extra.length + missing.length > 0) differences.push({ field: "keywords", in_file: extra, in_catalog: missing });
  return { differences, not_compared };
}

/** Who wrote the file and when it last says its metadata changed; and the raw type it was made for (a NEF and a CR3 of one name share an .xmp). */
export const writtenBy = (props: SidecarProps): { written_by: string | null; metadata_date: string | null; made_for: string | null } => ({
  written_by: textOf(props.get("xmp:CreatorTool")),
  metadata_date: textOf(props.get("xmp:MetadataDate")),
  made_for: textOf(props.get("photoshop:SidecarForExtension")),
});
