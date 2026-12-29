// What the photographer told the AI to remember (GitHub issue #482, step M1): their own words, kept as given, with the
// work they are about (`stage`) and, when they said so, the look, the kind of file or the catalog they hold for
// (`scope`). A preference is written only on the user's yes in the chat (mcp\tools-memory.ts, `confirmed`); the engine
// never writes one by itself, and none of them is a Develop value: values stay in intents and in the parameter map.
//
// stated.json holds the preferences in force; history.jsonl gets a line for every one added, replaced or forgotten, so a
// forgotten one can be read back. A file that does not read is left as it is and reported: nothing is delivered from it
// and nothing overwrites it. [inference: one memory per photographer, a catalog only as a scope, as decided on #482;
// stated: Jim, 2026-12-29, "Yes, this sounds good"]

import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeJson } from "../log/index.js";

export const STATED_SCHEMA_ID = "lrc-avg/memory-stated/1";
/** The kinds of work, as the tool groups name them (mcp\defs-shared.ts TOOL_GROUPS; masks count as develop); "any": all of them. */
export const STAGES = ["any", "develop", "library", "culling", "files"] as const;
export type Stage = (typeof STAGES)[number];
export const MAX_TEXT = 300;
export const MAX_PREFERENCES = 200;

const scopeSchema = z.strictObject({
  intent_id: z.string().min(1).optional(),
  category: z.string().min(1).optional(),
  pipeline: z.enum(["raw", "rendered"]).optional(),
  /** The catalog's file, as the plugin's hello gives it. */
  catalog: z.string().min(1).optional(),
});
export type Scope = z.infer<typeof scopeSchema>;

const preferenceSchema = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1).max(MAX_TEXT),
  stage: z.enum(STAGES),
  scope: scopeSchema,
  created: z.string(),
  /** The id of the preference this one took the place of. */
  replaces: z.string().optional(),
});
export type Preference = z.infer<typeof preferenceSchema>;
const fileSchema = z.strictObject({ schema: z.literal(STATED_SCHEMA_ID), preferences: z.array(preferenceSchema) });

export type MemoryErrorCode = "memory_not_found" | "memory_full" | "memory_unreadable" | "memory_busy";
export class MemoryError extends Error {
  readonly code: MemoryErrorCode;
  constructor(code: MemoryErrorCode, message: string) {
    super(message);
    this.name = "MemoryError";
    this.code = code;
  }
}

/** What a call is about: the stages its tool works in and, at a session's start, the look and the file. */
export type About = { stages: readonly Stage[]; intent_id?: string | undefined; category?: string | undefined; pipeline?: string | undefined; catalog?: string | undefined; /** false: leave out what holds for one look, category or kind of file only. */ scoped: boolean };

const sameFile = (a: string, b: string): boolean => a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();

/** Whether a preference holds for `about`: its stage, and every part of its scope. */
export function holdsFor(p: Preference, about: About): boolean {
  if (p.stage !== "any" && !about.stages.includes(p.stage)) return false;
  const s = p.scope;
  if (s.catalog !== undefined && (about.catalog === undefined || !sameFile(s.catalog, about.catalog))) return false;
  const narrow = s.intent_id !== undefined || s.category !== undefined || s.pipeline !== undefined;
  if (!about.scoped) return !narrow;
  return (s.intent_id === undefined || s.intent_id === about.intent_id) && (s.category === undefined || s.category === about.category) && (s.pipeline === undefined || s.pipeline === about.pipeline);
}

/** How long a change waits for another engine's, and after how long a lock file counts as left behind by an engine that ended [inference: the figures; a change takes milliseconds]. */
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 10_000;
const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** What a change gives back: the preference, and whether history.jsonl took its line (the change stands either way). */
export type Changed = { preference: Preference; history_saved: boolean };

export class StatedMemory {
  readonly dir: string;
  private cache: { stamp: string; preferences: Preference[]; problem: string | null } | null = null;

  constructor(dir: string) {
    this.dir = dir;
  }

  get file(): string {
    return path.join(this.dir, "stated.json");
  }

  /** The file's size and time of change: a new stamp means it was written (by this engine or by hand). */
  stamp(): string {
    try {
      const s = statSync(this.file);
      return `${s.size}:${s.mtimeMs}`;
    } catch {
      return "none";
    }
  }

  /** The preferences in force, oldest first; `problem` when the file is there and does not read (then none are given). */
  read(): { preferences: Preference[]; problem: string | null } {
    const stamp = this.stamp();
    if (this.cache?.stamp === stamp) return this.cache;
    let found: { preferences: Preference[]; problem: string | null } = { preferences: [], problem: null };
    if (existsSync(this.file)) {
      try {
        found = { preferences: fileSchema.parse(JSON.parse(readFileSync(this.file, "utf8"))).preferences, problem: null };
      } catch (err) {
        found = { preferences: [], problem: `${this.file} does not read as ${STATED_SCHEMA_ID}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}` };
      }
    }
    this.cache = { stamp, ...found };
    return this.cache;
  }

  /**
   * One change at a time across engines (Greptile, PR #484): the memory tools do not wait for the Lightroom lock, so two
   * engines could each read the file and the later write would drop the other's change. stated.lock is made with the
   * "wx" flag, which fails when the file is there, and removed after the change; one older than LOCK_STALE_MS is taken over.
   */
  private locked<T>(change: () => T): T {
    mkdirSync(this.dir, { recursive: true });
    const lock = path.join(this.dir, "stated.lock");
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        closeSync(openSync(lock, "wx"));
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        let age = 0;
        try {
          age = Date.now() - statSync(lock).mtimeMs;
        } catch {
          continue; // gone meanwhile
        }
        if (age > LOCK_STALE_MS) rmSync(lock, { force: true });
        else if (Date.now() > until) throw new MemoryError("memory_busy", "Another LrC-AVG engine is changing the memory right now. Nothing was changed: call again.");
        else pause(25);
      }
    }
    try {
      this.cache = null; // what another engine wrote meanwhile, even within one timestamp
      return change();
    } finally {
      rmSync(lock, { force: true });
    }
  }

  /** The preferences first; then the history line, whose failure does not undo the change and is reported (Greptile, PR #484). */
  private write(preferences: Preference[], action: string, changed: Preference, at: Date): Changed {
    writeJson(this.file, { schema: STATED_SCHEMA_ID, preferences });
    this.cache = null;
    try {
      appendFileSync(path.join(this.dir, "history.jsonl"), `${JSON.stringify({ at: at.toISOString(), action, preference: changed })}\n`, "utf8");
      return { preference: changed, history_saved: true };
    } catch {
      return { preference: changed, history_saved: false };
    }
  }

  private writable(): Preference[] {
    const { preferences, problem } = this.read();
    if (problem) throw new MemoryError("memory_unreadable", `${problem}. Nothing was changed: ask the user to repair or remove that file.`);
    return preferences;
  }

  /** Add a preference as the newest; with `replaces`, that one goes out (the newest are shown first: memory-notes.ts). */
  remember(input: { text: string; stage: Stage; scope: Scope; replaces?: string | undefined }, at: Date, newId: () => string = () => randomUUID().slice(0, 6)): Changed {
    return this.locked(() => {
      const all = this.writable();
      const old = input.replaces === undefined ? undefined : all.find((p) => p.id === input.replaces);
      if (input.replaces !== undefined && !old) throw new MemoryError("memory_not_found", `There is no preference "${input.replaces}" to replace (lr_review_memory lists them).`);
      if (!old && all.length >= MAX_PREFERENCES) throw new MemoryError("memory_full", `The memory holds ${MAX_PREFERENCES} preferences, its limit: forget or replace one first.`);
      let id = newId();
      while (all.some((p) => p.id === id)) id = randomUUID().slice(0, 8);
      const added: Preference = { id, text: input.text.trim(), stage: input.stage, scope: input.scope, created: at.toISOString(), ...(input.replaces !== undefined ? { replaces: input.replaces } : {}) };
      return this.write([...all.filter((p) => p !== old), added], old ? "replace" : "remember", added, at);
    });
  }

  /** Take a preference out; history.jsonl keeps it. */
  forget(id: string, at: Date): Changed {
    return this.locked(() => {
      const all = this.writable();
      const gone = all.find((p) => p.id === id);
      if (!gone) throw new MemoryError("memory_not_found", `There is no preference "${id}" (lr_review_memory lists them).`);
      return this.write(all.filter((p) => p !== gone), "forget", gone, at);
    });
  }
}
