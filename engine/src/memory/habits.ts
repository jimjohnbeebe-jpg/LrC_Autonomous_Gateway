// What the user usually asks for outside the edit (GitHub issue #482, step M4): where photos are imported from and
// copied to, how the folders and files are named, how they are exported, how they are looked through. The
// engine keeps the "how" arguments of each such call that worked (calls.jsonl, habit-store.ts) and counts them: a value
// given in at least HABIT_MIN_SHARE of the last calls of one kind of work (at least HABIT_MIN_CALLS, at most the last
// HABIT_WINDOW) is that work's usual value [inference: the figures; an import happens once a shoot, so three in a row
// is already weeks of work, and none of them was measured against real use]. For a folder, a folder that holds most of
// them counts too ("a folder in E:\DCIM": a card numbers its folders), never a drive itself. The usual values of one
// kind of work are proposed together, and are a habit only after the user's yes. Which photos a call named is never kept.
// An argument given most times and differently each time is part of the habit as one to ask for (`varies`), so that
// "as usual" never leaves it out. Once a habit is in force, a call that follows it is no evidence against it: a change
// is HABIT_MIN_CALLS calls in a row that do not follow it and agree with each other, and it is proposed only when it
// is as exact as the habit (first run on Lightroom 16.1, PR #494: one import into another folder between two usual
// ones had the engine offer "a folder in" for the exact folder). Ratings, flags and labels are not counted: three
// marks are one request, and what they are set to is the request, not a habit (same run). Whether an import copies at
// all is counted like a value: "not copied" is said only when at least HABIT_MIN_SHARE of the imports gave no folder to
// copy to, and when some copy and some do not, copying is asked for each time (`mixed`). The folder and file naming
// belong to copying, so their share is taken among the imports that copied (`of`), and an import that did not copy says
// nothing about them. A value that is asked for becomes a value of its own when the last HABIT_MIN_CALLS calls all gave
// it the same way: the habit then gets an offer to be made more exact (found with the counting code alone after PR #494).

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";

export const HABIT_MIN_CALLS = 3;
export const HABIT_WINDOW = 10;
export const HABIT_MIN_SHARE = 0.7;

export type HabitValue = string | number | boolean;
/** What a usual import without a folder to copy to is called: "as usual" then imports from the card itself, so it is said outright (second Lightroom run, PR #494). */
export const NOT_COPIED = "not copied: the photos stay where they are, for example on the card";
export type Call = { at: string; work: string; values: Record<string, HabitValue> };

/** `folder`: a folder path. `named`: a naming template. Only these are asked for when they differ each time: they decide where files land. */
/** `needs`: the argument this one goes with: it is counted only among the calls that gave that one. */
type Key = { name: string; label: string; folder?: true; named?: true; without?: string; needs?: string };
/** `defaults`: what the tool uses for an argument left out, where leaving it out is itself a way of working (a test holds them to the tool's own). */
type Work = { work: string; tool: string; title: string; stages: readonly string[]; keys: readonly Key[]; skip?: readonly string[]; defaults?: Readonly<Record<string, HabitValue>> };

/** The kinds of work, the tool of each and the arguments that say how the user works (not which photos). */
export const WORKS: readonly Work[] = [
  {
    work: "import",
    tool: "lr_import_photos",
    title: "import",
    stages: ["files"],
    skip: ["dry_run", "resume_after"],
    keys: [
      { name: "source", label: "from", folder: true },
      { name: "copy_to", label: "copied to", folder: true, without: NOT_COPIED },
      { name: "folder_template", label: "folders named", named: true, needs: "copy_to" },
      { name: "name_template", label: "files named", named: true, needs: "copy_to" },
      { name: "recursive", label: "subfolders too" },
      { name: "stack_gap_seconds", label: "stacked when taken within seconds" },
      { name: "metadata_preset", label: "metadata preset" },
      { name: "develop_preset", label: "Develop preset" },
      { name: "separate_jpegs", label: "a JPEG beside a raw as its own photo" },
    ],
  },
  {
    work: "look_through",
    tool: "lr_browse_files",
    title: "look through a card",
    stages: ["files", "culling"],
    skip: ["after", "files"],
    keys: [
      { name: "source", label: "in", folder: true },
      { name: "recursive", label: "subfolders too" },
      { name: "group", label: "bursts as one cell" },
    ],
  },
  {
    work: "export",
    tool: "lr_export_photos",
    title: "export",
    stages: ["files"],
    skip: ["done_before"],
    keys: [
      { name: "preset", label: "export preset" },
      { name: "folder", label: "into", folder: true },
      { name: "format", label: "format" },
      { name: "quality", label: "quality" },
      { name: "lossless", label: "lossless" },
      { name: "bit_depth", label: "bit depth" },
      { name: "color_space", label: "color space" },
      { name: "long_edge", label: "long edge in pixels" },
      { name: "width", label: "width" },
      { name: "height", label: "height" },
      { name: "on_existing", label: "a file of that name already there" },
      { name: "remove_location", label: "GPS position left out" },
      { name: "record", label: "a record of which file came from which photo" },
    ],
  },
  {
    work: "find_duplicates",
    tool: "lr_find_duplicates",
    title: "group near-identical photos",
    stages: ["culling"],
    defaults: { time_window_seconds: 5, max_distance: 10 },
    keys: [
      { name: "time_window_seconds", label: "taken within seconds" },
      { name: "max_distance", label: "how alike (max_distance)" },
    ],
  },
];
export const workOf = (work: string): Work | undefined => WORKS.find((w) => w.work === work);

const isValue = (v: unknown): v is HabitValue => (typeof v === "string" && v !== "") || typeof v === "number" || typeof v === "boolean";

/**
 * The folder of a `source`: import and a look through a card also take one photo file, and which photo it was is not
 * kept (Greptile, PR #494). A file that is there says so itself; one that is gone (a card taken out) is known by an
 * extension that starts with a letter.
 */
function folderOf(source: string): string {
  let file: boolean;
  try {
    file = statSync(source).isFile();
  } catch {
    file = /\.[A-Za-z][A-Za-z0-9]{1,4}$/.test(source);
  }
  return file ? path.win32.dirname(source.replace(/\//g, "\\")) : source;
}

/**
 * What a tool call that worked says about how the user works; null for a tool, or a call, that says nothing (a dry
 * run, a call that goes on with an earlier one). An argument left out counts with the tool's default where the
 * table names one (Greptile, PR #494).
 */
export function callOf(tool: string, args: Record<string, unknown>, at: Date): Call | null {
  const w = WORKS.find((x) => x.tool === tool);
  if (!w || (w.skip ?? []).some((k) => args[k] !== undefined && args[k] !== false)) return null;
  const values: Record<string, HabitValue> = {};
  for (const k of w.keys) {
    const v = args[k.name] ?? w.defaults?.[k.name];
    if (isValue(v)) values[k.name] = k.name === "source" && typeof v === "string" ? folderOf(v) : v;
  }
  // One photo opened larger is a look at that photo, not a look through the card (found with the counting code alone, PR #494).
  if (tool === "lr_browse_files" && typeof args["source"] === "string" && values["source"] !== args["source"]) return null;
  return { at: at.toISOString(), work: w.work, values }; // also with no value: the call still counts among the last ones
}

/** One usual value: given `count` times in the calls counted. `within`: not one folder but folders in this one. `of`: counted among this many calls, those that gave the argument it goes with (an import that copied), not among all. `none`: left out `count` times, which is itself the usual way (an import that does not copy). `mixed`: given only `count` times, neither usually given nor usually left out, so it is asked for. `varies`: given `count` times and differently each time (`value` is ""), so it is asked for. */
export type Usual = { value: HabitValue; count: number; within?: true; varies?: true; none?: true; mixed?: true; of?: number };
export type HabitEvidence = { calls: number; from: string; to: string };
export type HabitProposal = { id: string; work: string; values: Record<string, Usual>; evidence: HabitEvidence; replaces?: string };
export type Habit = { id: string; work: string; values: Record<string, Usual>; accepted: string; evidence: HabitEvidence };

const SEP = /[\\/]+/;
/** A folder path without its last separator, for comparing: case and the kind of slash do not tell two Windows folders apart. */
const norm = (p: string): string => p.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
const parts = (p: string): string[] => p.replace(/[\\/]+$/, "").split(SEP);
/** `p` and the folders above it, the drive or root itself left out, deepest first, as written. */
function withParents(p: string): string[] {
  const segs = parts(p);
  const sep = p.includes("\\") ? "\\" : "/";
  const out: string[] = [];
  const least = /^[\\/]{2}/.test(p) ? 3 : 2; // a network share is \\server\share: the folders in it count, not the share
  for (let n = segs.length; n >= 2 && segs.slice(0, n).filter((x) => x !== "").length >= least; n--) out.push(segs.slice(0, n).join(sep));
  return out;
}

function usualFolder(given: string[], calls: number): Usual | null {
  const need = Math.ceil(HABIT_MIN_SHARE * calls - 1e-9);
  const exact = new Map<string, number>();
  for (const g of given) exact.set(norm(g), (exact.get(norm(g)) ?? 0) + 1);
  const newest = [...given].reverse();
  for (const [key, count] of exact) if (count >= need) return { value: newest.find((g) => norm(g) === key) as string, count };
  // No one folder: the deepest folder that holds enough of them, the newest call's spelling.
  for (const candidate of newest.flatMap(withParents).sort((a, b) => parts(b).length - parts(a).length)) {
    const count = given.filter((g) => norm(g) === norm(candidate) || norm(g).startsWith(`${norm(candidate)}\\`)).length; // as `under`, declared below
    if (count >= need) return { value: candidate, count, within: true };
  }
  return null;
}

function usualValue(given: HabitValue[], calls: number): Usual | null {
  const counts = new Map<string, { value: HabitValue; count: number }>();
  for (const v of given) {
    const key = `${typeof v}:${String(v)}`;
    counts.set(key, { value: v, count: (counts.get(key)?.count ?? 0) + 1 });
  }
  const top = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  return top && top.count >= HABIT_MIN_SHARE * calls - 1e-9 ? top : null;
}

/** The usual values of one kind of work in `calls` (oldest first), from its last HABIT_WINDOW; null under HABIT_MIN_CALLS or when no value is usual. */
export function usual(calls: readonly Call[], work: string): { values: Record<string, Usual>; evidence: HabitEvidence } | null {
  const w = workOf(work);
  const counted = calls.filter((c) => c.work === work).slice(-HABIT_WINDOW);
  const first = counted[0];
  const last = counted[counted.length - 1];
  if (!w || !first || !last || counted.length < HABIT_MIN_CALLS) return null;
  const values: Record<string, Usual> = {};
  for (const k of w.keys) {
    const needs = k.needs;
    const base = needs === undefined ? counted : counted.filter((c) => c.values[needs] !== undefined);
    if (base.length === 0 || (needs !== undefined && base.length < 2)) continue; // one import that copied says too little about its naming
    const of = needs !== undefined && base.length < counted.length ? { of: base.length } : {};
    const given = base.flatMap((c) => c.values[k.name] ?? []);
    const found = k.folder ? usualFolder(given.filter((g) => typeof g === "string"), base.length) : usualValue(given, base.length);
    if (found) values[k.name] = { ...found, ...of };
    else if ((k.folder || k.named) && given.length >= HABIT_MIN_SHARE * base.length - 1e-9) values[k.name] = { value: "", count: given.length, varies: true, ...of };
    else if (k.without !== undefined && counted.length - given.length >= HABIT_MIN_SHARE * counted.length - 1e-9) values[k.name] = { value: "", count: counted.length - given.length, none: true };
    else if (k.without !== undefined) values[k.name] = { value: "", count: given.length, mixed: true };
  }
  return Object.values(values).every((u) => u.varies || u.none || u.mixed) ? null : { values, evidence: { calls: counted.length, from: first.at, to: last.at } };
}

function rank(u: Usual | undefined): number {
  return u === undefined ? 3 : u.varies || u.mixed ? 2 : u.within ? 1 : 0;
}

/** The values without their counts, for telling two sets apart: a folder whatever its case and slashes, any other value exactly (a file name template "WEB-{name}" is not "Web-{name}"; Greptile, PR #494). */
function flat(work: string, v: Record<string, Usual>): string {
  const folders = new Set((workOf(work)?.keys ?? []).flatMap((k) => (k.folder ? [k.name] : [])));
  return JSON.stringify(Object.keys(v).sort().map((k) => [k, folders.has(k) && typeof v[k]?.value === "string" ? norm(v[k]?.value as string) : v[k]?.value, v[k]?.within === true, v[k]?.varies === true, v[k]?.none === true, v[k]?.mixed === true]));
}

const under = (folder: string, parent: string): boolean => norm(folder) === norm(parent) || norm(folder).startsWith(`${norm(parent)}\\`);

/** Whether a call was done the habit's way: each of its values as the habit has it, in the habit's folder where that is "a folder in", given at all where it varies. */
export function follows(call: Call, habit: Pick<Habit, "work" | "values">): boolean {
  const keys = workOf(habit.work)?.keys ?? [];
  const folders = new Set(keys.flatMap((k) => (k.folder ? [k.name] : [])));
  return Object.entries(habit.values).every(([k, u]) => {
    const v = call.values[k];
    const needs = keys.find((x) => x.name === k)?.needs;
    if (needs !== undefined && call.values[needs] === undefined) return true; // naming says nothing where nothing was copied
    if (u.mixed) return true;
    if (u.none) return v === undefined;
    if (v === undefined) return false;
    if (u.varies) return true;
    if (folders.has(k) && typeof v === "string" && typeof u.value === "string") return u.within ? under(v, u.value) : norm(v) === norm(u.value);
    return v === u.value;
  });
}

/** The habit with what it asks for each time made exact, from calls that all follow it; null when they are too few or nothing settled. */
function settled(active: Habit, last: readonly Call[]): { values: Record<string, Usual>; evidence: HabitEvidence } | null {
  if (last.length < HABIT_MIN_CALLS || !last.every((c) => follows(c, active))) return null;
  const now = usual(last, active.work);
  if (!now) return null;
  const better = Object.entries(active.values).filter(([k, u]) => (u.varies || u.mixed) && now.values[k] !== undefined && rank(now.values[k]) < 2 && now.values[k]?.count === last.length);
  if (better.length === 0) return null;
  // Only what settled changes, and what belongs to it (the naming of an import that now always copies); the rest of the habit stays as it is.
  const keys = workOf(active.work)?.keys ?? [];
  const changed = new Set(better.map(([k]) => k));
  const values: Record<string, Usual> = {};
  for (const [name, old] of Object.entries(active.values)) {
    const k = keys.find((x) => x.name === name);
    const fresh = now.values[name];
    if (fresh !== undefined && (changed.has(name) || (k?.needs !== undefined && changed.has(k.needs)))) values[name] = fresh;
    else {
      // Kept as the habit has it, counted anew over these calls: the offer's numbers are all "of" them (Greptile, PR #495).
      const gave = last.filter((c) => c.values[name] !== undefined).length;
      const { of: _, ...kept } = old;
      values[name] = { ...kept, count: old.none ? last.length - gave : gave };
    }
  }
  for (const k of keys) if (k.needs !== undefined && changed.has(k.needs) && values[k.name] === undefined && now.values[k.name] !== undefined) values[k.name] = now.values[k.name] as Usual;
  return { values, evidence: now.evidence };
}

const loose = (u: Usual | undefined): number => (u === undefined ? 3 : u.varies || u.mixed ? 2 : u.within ? 1 : 0);

/**
 * What to ask the user about now: for each kind of work, its usual values over the calls since the user last decided
 * about it (`since`). With a habit in force only the calls after the last one that followed it are counted, and the
 * proposal must keep every value of the habit as exact as it is, unless those calls did not give it at all. One per
 * kind of work. Its id stays the same while the values do, whatever their counts, and is another after the user decided.
 */
export function habitProposals(calls: readonly Call[], state: { habits: readonly Habit[]; since: Readonly<Record<string, string>> }): HabitProposal[] {
  return WORKS.flatMap((w) => {
    const cut = state.since[w.work];
    const active = state.habits.find((h) => h.work === w.work);
    const since = calls.filter((c) => c.work === w.work && (cut === undefined || c.at > cut));
    const counted = active ? since.slice(since.findLastIndex((c) => follows(c, active)) + 1) : since;
    const departs = usual(counted, w.work);
    const recent = counted.slice(-HABIT_WINDOW);
    if (departs && active && Object.entries(active.values).some(([k, u]) => loose(departs.values[k]) > loose(u) && recent.some((c) => c.values[k] !== undefined))) return [];
    // Nothing departs from the habit: has something it asks for each time settled? The last HABIT_MIN_CALLS calls must all give it the same way.
    const found = departs ?? (active ? settled(active, since.slice(-HABIT_MIN_CALLS)) : null);
    if (!found || (active && flat(w.work, active.values) === flat(w.work, found.values))) return [];
    // The tool's own defaults are not a habit to ask about; after a habit, a return to them is.
    if (!active && Object.entries(found.values).every(([k, u]) => w.defaults?.[k] === u.value)) return [];
    const id = `u${createHash("sha1").update(JSON.stringify([w.work, flat(w.work, found.values), active?.id ?? null, cut ?? null])).digest("hex").slice(0, 5)}`;
    return [{ id, work: w.work, ...found, ...(active ? { replaces: active.id } : {}) }];
  });
}

const DRIVE = /^([A-Za-z]:|[\\/]{2}[^\\/]+[\\/][^\\/]+|~)?/;
/** A long path as its start and its last two folders: "C:\…\Trips\2026". */
export function shortPath(p: string): string {
  if (p.length <= 40) return p;
  const sep = p.includes("\\") ? "\\" : "/";
  const root = DRIVE.exec(p)?.[0] ?? "";
  const rest = p.slice(root.length).split(SEP).filter((x) => x !== "");
  return rest.length <= 2 ? p : `${root}${sep}…${sep}${rest.slice(-2).join(sep)}`;
}

const two = (n: number): string => String(n).padStart(2, "0");
/** A template with a day and a file name put in: "2026-12-30", "Trip-DSC_0001". */
function example(template: string, day: Date): string {
  return template.replace(/\{yyyy\}/g, String(day.getFullYear())).replace(/\{mm\}/g, two(day.getMonth() + 1)).replace(/\{dd\}/g, two(day.getDate())).replace(/\{name\}/g, "DSC_0001");
}

function valueText(k: Key, u: Usual, day: Date): string {
  if (u.none) return k.without ?? `${k.label}: not given`;
  if (u.mixed) return `${k.label}: only some of the time`;
  if (u.varies) return k.folder ? `${k.label} a different folder each time` : `${k.label}: different each time`;
  const v = u.value;
  if (k.name === "folder_template" && typeof v === "string") {
    const each = v.includes("{dd}") ? "day" : v.includes("{mm}") ? "month" : v.includes("{yyyy}") ? "year" : v.includes("{name}") ? "photo" : null;
    return each ? `a folder for each ${each}, like ${example(v, day)}` : `${k.label} ${v}`;
  }
  if (k.name === "name_template" && typeof v === "string") return `files named like ${example(v, day)}`;
  if (typeof v === "boolean") return `${k.label}: ${v ? "yes" : "no"}`;
  return `${k.label} ${u.within ? "a folder in " : ""}${k.folder ? shortPath(String(v)) : String(v)}`;
}

/** "from a folder in E:\DCIM (3 of 4), copied to D:\Photos (4 of 4), a folder for each day, like 2026-12-30 (4 of 4)"; `day` is the day of the examples. */
export function valuesText(work: string, values: Record<string, Usual>, calls: number | null, day: Date): string {
  const w = workOf(work);
  const said = (w?.keys ?? []).flatMap((k) => {
    const u = values[k.name];
    return u ? [`${valueText(k, u, day)}${calls === null ? "" : u.of !== undefined ? ` (${u.count} of the ${u.of} copied)` : ` (${u.count} of ${calls})`}`] : [];
  });
  return said.join(", ");
}

/** The values of `old` that `next` no longer has, in words; "" when none. */
export function droppedText(work: string, old: Record<string, Usual>, next: Record<string, Usual>, day: Date): string {
  const w = workOf(work);
  return (w?.keys ?? []).flatMap((k) => (old[k.name] !== undefined && !old[k.name]?.none && !old[k.name]?.mixed && (next[k.name] === undefined || next[k.name]?.none === true) ? [valueText(k, old[k.name] as Usual, day)] : [])).join(", ");
}

/** The values that can be passed to the tool as they are: those of one exact value. */
export function argumentsOf(values: Record<string, Usual>): Record<string, HabitValue> {
  return Object.fromEntries(Object.entries(values).flatMap(([k, u]) => (u.within || u.varies || u.none || u.mixed ? [] : [[k, u.value]])));
}

/** The arguments the user gives each time, differently: never left out, always asked for or looked up. */
export function asksFor(values: Record<string, Usual>): string[] {
  return Object.entries(values).flatMap(([k, u]) => (u.within || u.varies || u.mixed ? [k] : []));
}
