// A smart collection's saved search description (plugin CollectionEdit.describe) read back as lr_search_photos'
// filters: the inverse of search.ts searchCriteria (issue #309; upstream's savedFilters does the same [upstream claim:
// Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/HandlerSearch.lua:123-195]). A description counts as
// expressible only when the filters read from it encode to the same rules again, so nothing in it is dropped unseen.
//
// LrC 15.6 gave a rule back exactly as createSmartCollection was given it, { criteria, operation, value } under "1"
// beside combine = "intersect" [handle: docs\reports\phase11\CATALOG-PARITY\run2\
// catalog_check_2026-10-28T04-15-41-490Z.json, search_description]. That was one labelColor rule. LrC
// 16.1 gave ten kinds back, all read as the filters they were made from [handle: docs\reports\phase11\LIBRARY-309.md, run of 2026-12-24, LrC 16.1].
// Other releases may write them otherwise [unverified], so rule() allows: a number as text, a midnight time after a day, a Boolean rule
// with any value or none, and value2 or value_units where the operation has no use for them.

import type { SearchCriterion } from "../bridge/index.js";
import { FILE_TYPES, LABEL_VALUES, PICK, isCalendarDay, searchCriteria, shiftDay, type FileType, type LabelName, type SearchFilters } from "./search.js";
import { MAX_KEYWORDS } from "./write.js";

type Raw = Record<string, unknown>;
const NUMBERS = new Set(["rating", "pick", "labelColor", "isoSpeedRating", "focalLength"]);
const MIDNIGHT = /^(\d{4}-\d{2}-\d{2})[T ]00:00:00$/;
const isTable = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** One entry as searchCriteria writes it, or null: a nested group, a field that is not in our rules, a value of another kind. */
function rule(raw: unknown): SearchCriterion | null {
  if (!isTable(raw)) return null;
  const { criteria, operation, value, value2, value_units, ...rest } = raw;
  if (typeof criteria !== "string" || typeof operation !== "string" || Object.keys(rest).length > 0) return null;
  const day = (v: unknown): unknown => (criteria === "captureTime" && typeof v === "string" ? v.replace(MIDNIGHT, "$1") : v);
  if (operation === "in") {
    const [from, to] = [day(value), day(value2)];
    return typeof from === "string" && typeof to === "string" ? { criteria, operation, value: from, value2: to } : null;
  }
  // "value2: ... For operation = "in"", "value_units: ... For date fields with operation = "inLast", or notInLast" [handle: LrCatalog.html, findPhotos].
  if (value_units !== undefined && /inlast/i.test(operation)) return null;
  let v = day(value);
  if (NUMBERS.has(criteria) && typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) v = Number(v);
  if (operation === "isTrue" || operation === "isFalse") v = operation === "isTrue"; // the operation says it all
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? { criteria, operation, value: v } : null;
}

/** The entries of a description whose rules must all match, or null for any other. A lone rule may stand without a list. */
function rules(description: unknown): SearchCriterion[] | null {
  if (!isTable(description)) return null;
  const { combine, ...entries } = "criteria" in description ? { "1": description } : description;
  if (combine !== undefined && combine !== "intersect") return null; // "The default value for the "combine" field is "intersect"" [handle: LrCatalog.html, createSmartCollection]
  if (Object.keys(entries).some((k) => !/^\d+$/.test(k))) return null;
  const out = Object.values(entries).map(rule);
  return out.length > 0 && out.every((r) => r !== null) ? out : null;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" && v === v.trim() && v.length <= 200 ? v : undefined);
const above0 = (v: unknown): number | undefined => (typeof v === "number" && v > 0 ? v : undefined);
const nameOf = <K extends string>(table: Record<K, unknown>, v: unknown): K | undefined => (Object.keys(table) as K[]).find((k) => table[k] === v);
const dayOf = (v: unknown, shift = 0): string | undefined => (typeof v === "string" && isCalendarDay(v) ? shiftDay(v, shift) : undefined);

/** The filter one rule stands for, undefined inside when its value is outside what the tools take; the operation is checked by filtersOf. */
function filter({ criteria, operation, value, value2 }: SearchCriterion): SearchFilters {
  switch (criteria) {
    case "filename":
      return { filename: typeof value === "string" && value !== "" ? value : undefined };
    case "keywords":
      return { keywords: typeof value === "string" && value !== "" ? [value] : undefined };
    case "rating":
      return { rating: [0, 1, 2, 3, 4, 5].find((n) => n === value) };
    case "camera":
      return { camera: text(value) };
    case "lens":
      return { lens: text(value) };
    case "isoSpeedRating":
      return { iso: above0(value) };
    case "focalLength":
      return { focal_length: above0(value) };
    case "pick":
      return { flag: nameOf(PICK, value) };
    case "labelColor":
      return { color_label: nameOf<LabelName>(LABEL_VALUES, value) };
    case "hasAdjustments":
      return { edited: operation === "isTrue" };
    case "fileFormat":
      return { file_type: FILE_TYPES.find((t): t is FileType => t === value) };
    case "captureTime":
      if (operation === "in") return { start_date: dayOf(value), end_date: dayOf(value2) };
      return operation === ">" ? { start_date: dayOf(value, 1) } : { end_date: dayOf(value, -1) };
    default:
      return {};
  }
}

/** True when the description holds exactly these rules, in any order. */
export function rulesMatch(description: unknown, criteria: readonly SearchCriterion[]): boolean {
  const keys = (list: readonly SearchCriterion[]): string => list.map((c) => JSON.stringify([c.criteria, c.operation, c.value, c.value2 ?? null])).sort().join("\n");
  const held = rules(description);
  return held !== null && keys(held) === keys(criteria);
}

/** The lr_search_photos filters a saved description stands for, or null when they cannot express all of it. */
export function filtersOf(description: unknown): SearchFilters | null {
  const all = (rules(description) ?? []).map(filter);
  const filters: SearchFilters = Object.assign({}, ...all);
  const keywords = all.flatMap((f) => f.keywords ?? []);
  if (keywords.length > 0) filters.keywords = keywords;
  if (filters.start_date && filters.end_date && filters.start_date > filters.end_date) return null;
  if (keywords.length > MAX_KEYWORDS) return null; // the tools would refuse them again, so an undo could not send them back
  return all.length > 0 && rulesMatch(description, searchCriteria(filters)) ? filters : null;
}
