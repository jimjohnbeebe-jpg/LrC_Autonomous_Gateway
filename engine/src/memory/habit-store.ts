// The files of the habits (GitHub issue #482, step M4; habits.ts), in the memory folder:
//   calls.jsonl  one line per counted tool call, appended: when, the kind of work, its "how" arguments. Folder paths
//                are in it; photo names, uuids and pictures are not. Only its end is ever read (TAIL_BYTES), so a
//                long file costs a call no more than a short one (Greptile, PR #494).
//   habits.json  the habits the user said yes to, one per kind of work, and `since`: when the user last decided about
//                a kind of work, so that calls before it are not counted again.
// Changes to habits.json hold the folder's lock and add a line to history.jsonl (lock.ts).

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeJson } from "../log/index.js";
import { habitProposals, workOf, type Call, type Habit, type HabitProposal } from "./habits.js";
import { MemoryError, appendHistory, withLock } from "./lock.js";

export const HABITS_SCHEMA_ID = "lrc-avg/memory-habits/1";
/** The newest lines of calls.jsonl that are counted [inference: the figure; a habit needs the last ten calls of its kind]. */
export const MAX_CALLS_READ = 2000;
/** How much of the end of calls.jsonl is read: MAX_CALLS_READ lines of up to about 500 bytes [inference: a line with four folder paths]. */
const TAIL_BYTES = MAX_CALLS_READ * 512;

/** The last `bytes` of a file as text; "" when it is not there. A line cut by the start of the window does not parse and is passed over. */
function tail(file: string, bytes: number): string {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return "";
  }
  try {
    const size = statSync(file).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

const value = z.union([z.string(), z.number(), z.boolean()]);
const callSchema = z.strictObject({ at: z.string().min(1), work: z.string().min(1), values: z.record(z.string(), value) });
const usualSchema = z.strictObject({ value, count: z.number().int().min(1), within: z.literal(true).optional(), varies: z.literal(true).optional(), none: z.literal(true).optional(), mixed: z.literal(true).optional(), of: z.number().int().min(1).optional() });
const evidenceSchema = z.strictObject({ calls: z.number().int().min(1), from: z.string(), to: z.string() });
const habitSchema = z.strictObject({ id: z.string().min(1), work: z.string().min(1), values: z.record(z.string(), usualSchema), accepted: z.string().min(1), evidence: evidenceSchema });
const fileSchema = z.strictObject({ schema: z.literal(HABITS_SCHEMA_ID), habits: z.array(habitSchema), since: z.record(z.string(), z.string()) });

type State = { habits: Habit[]; since: Record<string, string>; problem: string | null };
export type HabitDecided = { habit: Habit | null; history_saved: boolean };

export class HabitMemory {
  readonly dir: string;
  private cache: ({ stamp: string } & State) | null = null;

  constructor(dir: string) {
    this.dir = dir;
  }

  get file(): string {
    return path.join(this.dir, "habits.json");
  }

  get callsFile(): string {
    return path.join(this.dir, "calls.jsonl");
  }

  /** Keep one call. Never throws: a tool's result does not depend on the memory. */
  record(call: Call): boolean {
    try {
      mkdirSync(this.dir, { recursive: true });
      const end = tail(this.callsFile, 1);
      const cut = end !== "" && end !== "\n" ? "\n" : ""; // a line cut off by a crash (store.ts sweep)
      appendFileSync(this.callsFile, `${cut}${JSON.stringify(call)}\n`, "utf8");
      return true;
    } catch {
      return false;
    }
  }

  /** The newest MAX_CALLS_READ calls that read, oldest first. */
  calls(): Call[] {
    try {
      const out: Call[] = [];
      for (const raw of tail(this.callsFile, TAIL_BYTES).split("\n").slice(-MAX_CALLS_READ - 1)) {
        if (raw.trim() === "") continue;
        try {
          const line = callSchema.parse(JSON.parse(raw));
          if (workOf(line.work)) out.push(line as Call);
        } catch {
          // not a line of this schema
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  private stamp(): string {
    try {
      const s = statSync(this.file);
      return `${s.size}:${s.mtimeMs}`;
    } catch {
      return "none";
    }
  }

  /** The habits in force; `problem` when the file is there and does not read (then none are given). */
  read(): State {
    const stamp = this.stamp();
    if (this.cache?.stamp === stamp) return this.cache;
    let found: State = { habits: [], since: {}, problem: null };
    if (existsSync(this.file)) {
      try {
        const { habits, since } = fileSchema.parse(JSON.parse(readFileSync(this.file, "utf8")));
        found = { habits: habits as Habit[], since, problem: null };
      } catch (err) {
        found = { habits: [], since: {}, problem: `${this.file} does not read as ${HABITS_SCHEMA_ID}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}` };
      }
    }
    this.cache = { stamp, ...found };
    return this.cache;
  }

  /** What to ask the user about now (habits.ts habitProposals); none when habits.json does not read. */
  proposals(): HabitProposal[] {
    const { habits, since, problem } = this.read();
    return problem ? [] : habitProposals(this.calls(), { habits, since });
  }

  private change(action: string, work: string, at: Date, next: (all: Habit[]) => { habits: Habit[]; habit: Habit | null; record: unknown }): HabitDecided {
    return withLock(this.dir, () => {
      this.cache = null;
      const { habits, since, problem } = this.read();
      if (problem) throw new MemoryError("memory_unreadable", `${problem}. Nothing was changed: ask the user to repair or remove that file.`);
      const made = next(habits);
      writeJson(this.file, { schema: HABITS_SCHEMA_ID, habits: made.habits, since: { ...since, [work]: at.toISOString() } });
      this.cache = null;
      return { habit: made.habit, history_saved: appendHistory(this.dir, { at: at.toISOString(), action, habit: made.record }) };
    });
  }

  /** The user's yes: this is how that kind of work is done "as usual" from now on; the habit it had goes out. */
  accept(p: HabitProposal, at: Date): HabitDecided {
    return this.change(p.replaces ? "change_habit" : "habit", p.work, at, (all) => {
      const habit: Habit = { id: `h${p.id.slice(1)}`, work: p.work, values: p.values, accepted: at.toISOString(), evidence: p.evidence };
      return { habits: [...all.filter((h) => h.work !== p.work), habit], habit, record: habit };
    });
  }

  /** The user's no: nothing is kept, and the calls so far are not counted for this kind of work again. */
  decline(p: HabitProposal, at: Date): HabitDecided {
    return this.change("decline_habit", p.work, at, (all) => ({ habits: all, habit: null, record: { work: p.work, values: p.values, evidence: p.evidence } }));
  }

  /** Take one out; history.jsonl keeps it. Null: there is none of that id. */
  forget(id: string, at: Date): HabitDecided | null {
    const gone = this.read().habits.find((h) => h.id === id);
    if (!gone) return null;
    return this.change("forget_habit", gone.work, at, (all) => ({ habits: all.filter((h) => h.id !== id), habit: gone, record: gone }));
  }
}
