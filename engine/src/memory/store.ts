// Where the memory is kept and how the digest is filled (GitHub issue #482, step M0; digest.ts). The folder is
// <Documents>\LrC-AVG\memory, or LRC_AVG_MEMORY_DIR when set: outside AppData, like the intents folder, because Claude
// Desktop from the Microsoft Store keeps files saved under AppData inside its own data (intents\folder.ts header,
// issue #180). It holds settings and numbers, never an image.
//
// digest.jsonl gets one line per ended session, appended, never rewritten. A sweep lists the session log folder and
// reads only the logs it has no line for: each line names its log file, so a finished log is read once. A log that
// cannot be read, an older schema's (v1) or a session still open is passed over and looked at again the next time.
// The session logs written before this step are taken in by the first sweep.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { documentsFolder } from "../intents/index.js";
import { sessionLogSchema } from "../log/index.js";
import { digestLineSchema, digestOf, type DigestLine } from "./digest.js";
import { HabitMemory } from "./habit-store.js";
import { LearnedMemory } from "./learned.js";
import { StatedMemory } from "./stated.js";

/** LRC_AVG_MEMORY_DIR when set, else <Documents>\LrC-AVG\memory. `documentsDir` is for the tests. */
export function defaultMemoryDir(env: NodeJS.ProcessEnv = process.env, documentsDir: () => string = documentsFolder): string {
  return env["LRC_AVG_MEMORY_DIR"] || path.join(documentsDir(), "LrC-AVG", "memory");
}

/** A session log's file name, <yyyymmdd>-<short id>.json; its recipe (.recipe.json) does not match (log\session-log.ts SessionLogFiles). */
const SESSION_LOG = /^(\d{8}-[^.]+)\.json$/;

export type Sweep = { added: number; skipped: number };

export class MemoryStore {
  readonly dir: string;
  /** What the user told the AI to remember (stated.ts, step M1). */
  readonly stated: StatedMemory;
  /** The tendencies in the user's corrections that they said yes to (learned.ts, step M2). */
  readonly learned: LearnedMemory;
  /** How the user usually imports, exports, looks through a card and searches for near-identical photos, by their yes (habit-store.ts, step M4). */
  readonly habits: HabitMemory;

  constructor(dir: string = defaultMemoryDir()) {
    this.dir = dir;
    this.stated = new StatedMemory(dir);
    this.learned = new LearnedMemory(dir);
    this.habits = new HabitMemory(dir);
  }

  get digestPath(): string {
    return path.join(this.dir, "digest.jsonl");
  }

  /** Every line that reads, oldest first, one per session log (two engines may have added the same one); a line cut off by a crash is passed over. */
  digest(): DigestLine[] {
    if (!existsSync(this.digestPath)) return [];
    const lines = new Map<string, DigestLine>();
    for (const raw of readFileSync(this.digestPath, "utf8").split("\n")) {
      if (raw.trim() === "") continue;
      try {
        const line = digestLineSchema.parse(JSON.parse(raw));
        if (!lines.has(line.file)) lines.set(line.file, line);
      } catch {
        // not a line of this schema
      }
    }
    return [...lines.values()];
  }

  /**
   * Add a line for each ended session in `logDir` that has none yet, oldest first. Never throws: the memory must not
   * stop the engine. `skipped`: logs looked at and not taken (open, unreadable, or not schema v2).
   */
  sweep(logDir: string): Sweep {
    try {
      const have = new Set(this.digest().map((l) => l.file));
      const names = readdirSync(logDir).flatMap((f) => SESSION_LOG.exec(f)?.[1] ?? []).filter((n) => !have.has(n));
      const lines = names.flatMap((name) => this.read(logDir, name) ?? []).sort((a, b) => a.ended.localeCompare(b.ended));
      if (lines.length > 0) {
        mkdirSync(this.dir, { recursive: true });
        // A crash may have left the last line cut off, with no line end: start on a new line, or the first new line
        // would be joined to it and not read (Greptile, PR #483).
        const tail = existsSync(this.digestPath) && !readFileSync(this.digestPath, "utf8").endsWith("\n") ? "\n" : "";
        appendFileSync(this.digestPath, tail + lines.map((l) => `${JSON.stringify(l)}\n`).join(""), "utf8");
      }
      return { added: lines.length, skipped: names.length - lines.length };
    } catch {
      return { added: 0, skipped: 0 };
    }
  }

  private read(logDir: string, name: string): DigestLine | null {
    try {
      const log = sessionLogSchema.safeParse(JSON.parse(readFileSync(path.join(logDir, `${name}.json`), "utf8")));
      return log.success ? digestOf(log.data, name) : null;
    } catch {
      return null;
    }
  }
}
