// What the user usually asks for outside the edit (GitHub issue #482, step M4): where photos are imported from and
// copied to, how the folders and files are named, how they are exported, how they are looked through and marked. The
// engine keeps the "how" arguments of each such call that worked (calls.jsonl, habit-store.ts) and counts them: a value
// given in at least HABIT_MIN_SHARE of the last calls of one kind of work (at least HABIT_MIN_CALLS, at most the last
// HABIT_WINDOW) is that work's usual value [inference: the figures; an import happens once a shoot, so three in a row
// is already weeks of work, and none of them was measured against real use]. For a folder, a folder that holds most of
// them counts too ("a folder in E:\DCIM": a card numbers its folders), never a drive itself. The usual values of one
// kind of work are proposed together, and are a habit only after the user's yes. Which photos a call named is never kept.

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import path from "node:path";

export const HABIT_MIN_CALLS = 3;
export const HABIT_WINDOW = 10;
export const HABIT_MIN_SHARE = 0.7;

export type HabitValue = string | number | boolean;
export type Call = { at: string; work: string; values: Record<string, HabitValue> };

type Key = { name: string; label: string; folder?: true };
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
      { name: "copy_to", label: "copied to", folder: true },
      { name: "folder_template", label: "folders named" },
      { name: "name_template", label: "files named" },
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
  { work: "marks", tool: "", title: "mark photos", stages: ["culling", "library"], keys: [{ name: "with", label: "with" }] },
];
export const workOf = (work: string): Work | undefined => WORKS.find((w) => w.work === work);

/** The three marking tools, and what each marks with; taking a mark off is not marking. */
const MARKS: Record<string, { with: string; arg: string; off: HabitValue }> = {
  lr_set_flag: { with: "pick and reject flags", arg: "flag", off: "none" },
  lr_set_rating: { with: "stars", arg: "rating", off: 0 },
  lr_set_color_label: { with: "color labels", arg: "label", off: "none" },
};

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
  const mark = MARKS[tool];
  if (mark) return args[mark.arg] === undefined || args[mark.arg] === mark.off ? null : { at: at.toISOString(), work: "marks", values: { with: mark.with } };
  const w = WORKS.find((x) => x.tool === tool);
  if (!w || (w.skip ?? []).some((k) => args[k] !== undefined && args[k] !== false)) return null;
  const values: Record<string, HabitValue> = {};
  for (const k of w.keys) {
    const v = args[k.name] ?? w.defaults?.[k.name];
    if (isValue(v)) values[k.name] = k.name === "source" && typeof v === "string" ? folderOf(v) : v;
  }
  return { at: at.toISOString(), work: w.work, values }; // also with no value: the call still counts among the last ones
}

/** One usual value: given `count` times in the calls counted; `within`: not one folder but folders in this one. */
export type Usual = { value: HabitValue; count: number; within?: true };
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
    const count = given.filter((g) => norm(g) === norm(candidate) || norm(g).startsWith(`${norm(candidate)}\\`)).length;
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
    const given = counted.flatMap((c) => c.values[k.name] ?? []);
    const found = k.folder ? usualFolder(given.filter((g) => typeof g === "string"), counted.length) : usualValue(given, counted.length);
    if (found) values[k.name] = found;
  }
  return Object.keys(values).length === 0 ? null : { values, evidence: { calls: counted.length, from: first.at, to: last.at } };
}

/** The values without their counts, for telling two sets apart: a folder whatever its case and slashes, any other value exactly (a file name template "WEB-{name}" is not "Web-{name}"; Greptile, PR #494). */
function flat(work: string, v: Record<string, Usual>): string {
  const folders = new Set((workOf(work)?.keys ?? []).flatMap((k) => (k.folder ? [k.name] : [])));
  return JSON.stringify(Object.keys(v).sort().map((k) => [k, folders.has(k) && typeof v[k]?.value === "string" ? norm(v[k]?.value as string) : v[k]?.value, v[k]?.within === true]));
}

/**
 * What to ask the user about now: for each kind of work, its usual values over the calls since the user last decided
 * about it (`since`), unless they are the habit in force. One per kind of work. Its id stays the same while the
 * values do, whatever their counts, and is another after the user decided.
 */
export function habitProposals(calls: readonly Call[], state: { habits: readonly Habit[]; since: Readonly<Record<string, string>> }): HabitProposal[] {
  return WORKS.flatMap((w) => {
    const cut = state.since[w.work];
    const found = usual(calls.filter((c) => cut === undefined || c.at > cut), w.work);
    const active = state.habits.find((h) => h.work === w.work);
    if (!found || (active && flat(w.work, active.values) === flat(w.work, found.values))) return [];
    // The tool's own defaults are not a habit to ask about; after a habit, a return to them is.
    if (!active && Object.entries(found.values).every(([k, u]) => w.defaults?.[k] === u.value)) return [];
    const id = `u${createHash("sha1").update(JSON.stringify([w.work, flat(w.work, found.values), active?.id ?? null, cut ?? null])).digest("hex").slice(0, 5)}`;
    return [{ id, work: w.work, ...found, ...(active ? { replaces: active.id } : {}) }];
  });
}

const shown = (v: HabitValue): string => (typeof v === "boolean" ? (v ? "yes" : "no") : String(v));

/** "from a folder in E:\DCIM (3 of 4), copied to D:\Photos (4 of 4), folders named {yyyy}-{mm}-{dd} (4 of 4)". */
export function valuesText(work: string, values: Record<string, Usual>, calls: number | null): string {
  const w = workOf(work);
  return (w?.keys ?? [])
    .flatMap((k) => {
      const u = values[k.name];
      if (!u) return [];
      return [`${k.label} ${u.within ? "a folder in " : ""}${shown(u.value)}${calls === null ? "" : ` (${u.count} of ${calls})`}`];
    })
    .join(", ");
}

/** The values that can be passed to the tool as they are: those of one exact value. */
export function argumentsOf(values: Record<string, Usual>): Record<string, HabitValue> {
  return Object.fromEntries(Object.entries(values).flatMap(([k, u]) => (u.within || k === "with" ? [] : [[k, u.value]])));
}
