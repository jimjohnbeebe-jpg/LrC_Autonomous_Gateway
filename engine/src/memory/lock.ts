// One change at a time to the memory folder, across engines, and the history line of a change (GitHub issue #482).
// The memory tools do not wait for the Lightroom lock, so two engines could each read a file and the later write would
// drop the other's change (Greptile, PR #484). stated.lock is made with the "wx" flag, which fails when the file is
// there, and removed after the change; one older than LOCK_STALE_MS is taken over. It guards stated.json and
// learned.json alike, under the name step M1 gave it.

import { appendFileSync, closeSync, mkdirSync, openSync, rmSync, statSync } from "node:fs";
import path from "node:path";

export type MemoryErrorCode = "memory_not_found" | "memory_full" | "memory_unreadable" | "memory_busy";
export class MemoryError extends Error {
  readonly code: MemoryErrorCode;
  constructor(code: MemoryErrorCode, message: string) {
    super(message);
    this.name = "MemoryError";
    this.code = code;
  }
}

/** How long a change waits for another engine's, and after how long a lock file counts as left behind by an engine that ended [inference: the figures; a change takes milliseconds]. */
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 10_000;
const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Run `change` holding the folder's lock; MemoryError memory_busy when another engine holds it for LOCK_WAIT_MS. */
export function withLock<T>(dir: string, change: () => T): T {
  mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, "stated.lock");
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
    return change();
  } finally {
    rmSync(lock, { force: true });
  }
}

/** Add a line to history.jsonl; false when it could not be written (the change it records stands either way). */
export function appendHistory(dir: string, line: Record<string, unknown>): boolean {
  try {
    appendFileSync(path.join(dir, "history.jsonl"), `${JSON.stringify(line)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}
