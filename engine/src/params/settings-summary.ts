// The numbers of lr_summarize_develop_settings (GitHub issue #309), pure: median, minimum, maximum, count and
// most common value (issue #328: one look synced over a shoot is no habit) of each numeric canonical setting, per camera, pipeline and ISO bucket. The buckets and the mean of the middle two for an even
// count are upstream's [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/
// HandlerStyleSummary.lua]; the split by pipeline is ours, as temperature and tint are in other units on a
// rendered photo (canonical.ts RENDERED_PARAMS).

import type { CanonicalSettings } from "./map.js";

export type SettingsRecord = { camera: string | null; iso: number | null; /** The capture date as a day number; null when not known. */ day?: number | null; pipeline: string; settings: CanonicalSettings };
/** `most_common`: the value most photos share, and `same`, how many; left out when no two share one. */
type Stats = { median: number; min: number; max: number; count: number; most_common?: number; same?: number };
export type SettingsGroup = { camera: string | null; pipeline: string; iso: string; photos: number; capture_dates: CaptureDates; settings: Record<string, Stats> };
/** `dates`: how many days the photos were taken on; `largest`: how many are of the day with most; `mostly_one_date`: more than half are of one day. */
type CaptureDates = { dates: number; largest: number; mostly_one_date: boolean; unknown?: number };

const BUCKETS = [[400, "1-400"], [1600, "401-1600"], [6400, "1601-6400"], [Infinity, "6401+"]] as const;
const ISO_ORDER: string[] = [...BUCKETS.map(([, name]) => name), "unknown"];
const bucketOf = (iso: number | null): string => (iso === null || !(iso > 0) ? "unknown" : (BUCKETS.find(([top]) => iso <= top)?.[1] ?? "unknown"));
const round = (v: number): number => Math.round(v * 1e4) / 1e4;

function stats(values: number[]): Stats {
  const v = [...values].sort((a, b) => a - b);
  const at = (i: number): number => v[i] as number;
  const mid = v.length >> 1;
  const counts = new Map<number, number>();
  for (const x of v.map(round)) counts.set(x, (counts.get(x) ?? 0) + 1);
  const [most_common, same] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
  return { median: round(v.length % 2 === 1 ? at(mid) : (at(mid - 1) + at(mid)) / 2), min: round(at(0)), max: round(at(v.length - 1)), count: v.length, ...(same > 1 ? { most_common, same } : {}) };
}

function captureDates(records: readonly SettingsRecord[]): CaptureDates {
  const days = new Map<number, number>();
  for (const { day } of records) if (day != null) days.set(day, (days.get(day) ?? 0) + 1);
  const largest = Math.max(0, ...days.values());
  const unknown = records.filter((r) => r.day == null).length;
  return { dates: days.size, largest, mostly_one_date: records.length > 1 && largest * 2 > records.length, ...(unknown > 0 ? { unknown } : {}) };
}

/** The groups, the largest first; a setting that is 0 on every photo of a group is left out of it. */
export function summarizeSettings(records: readonly SettingsRecord[]): SettingsGroup[] {
  const groups = new Map<string, { head: Omit<SettingsGroup, "photos" | "capture_dates" | "settings">; records: SettingsRecord[] }>();
  for (const r of records) {
    const head = { camera: r.camera, pipeline: r.pipeline, iso: bucketOf(r.iso) };
    const key = JSON.stringify(head);
    const g = groups.get(key) ?? { head, records: [] };
    g.records.push(r);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(({ head, records: rs }) => {
      const values: Record<string, number[]> = {};
      for (const r of rs) for (const [name, v] of Object.entries(r.settings)) if (typeof v === "number") (values[name] ??= []).push(v);
      const used = Object.entries(values).filter(([, vs]) => vs.some((v) => v !== 0));
      return { ...head, photos: rs.length, capture_dates: captureDates(rs), settings: Object.fromEntries(used.map(([name, vs]) => [name, stats(vs)])) };
    })
    .sort((a, b) => b.photos - a.photos || String(a.camera).localeCompare(String(b.camera)) || ISO_ORDER.indexOf(a.iso) - ISO_ORDER.indexOf(b.iso));
}
