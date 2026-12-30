// `npm run looks:eval -- --memory` (GitHub issue #482, step M3; the harness of issue #481): the blind test of memory
// on against memory off. Both arms edit with the same look; they differ only in the memory folder the edit's engine
// reads (LRC_AVG_MEMORY_DIR, memory\store.ts defaultMemoryDir):
//   - when the run begins, the photographer's memory folder is copied once to <run>\memory-snapshot;
//   - a memory-on edit gets a fresh copy of that snapshot, a memory-off edit an empty folder, each under
//     <run>\memory\<nn><slot> (the name does not tell the arms apart);
// so every edit starts from the same memory and nothing the unattended client does reaches the photographer's memory.
// Each edit's engine also records the run's log folder in the shared list of log folders (settings\log-folders.ts),
// from which any later engine would take the run's edits into the photographer's record as edits of their own
// (Greptile, PR #496): the harness takes the folder off that list after every edit (keepOutOfRecord), while it holds
// the Lightroom bridge again and no other engine runs. lr_get_session_log then finds such a session only by its path.
// After an edit, the record its engine wrote into that folder (digest.jsonl) says which learned preferences the edit
// started from; it is kept in the run file and shown only with the reveal.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { MemoryStore, byText, kindText } from "../memory/index.js";
import { KnownLogFolders } from "../settings/index.js";
import type { Arm, EvalMemory, Slot } from "./looks-eval.js";

export const SNAPSHOT = "memory-snapshot";

/** What in a memory folder reaches an edit: the preferences told for editing (stage "any" or "develop") and the learned ones, in words. */
export function memoryFacts(dir: string): { develop_preferences: number; learned: string[]; problems: string[] } {
  const store = new MemoryStore(dir);
  const stated = store.stated.read();
  const learned = store.learned.read();
  return {
    develop_preferences: stated.preferences.filter((p) => p.stage === "any" || p.stage === "develop").length,
    learned: learned.overlays.map((o) => `${o.name} ${byText(o.value)} in ${kindText(o)}`),
    problems: [stated.problem, learned.problem].flatMap((p) => p ?? []),
  };
}

/**
 * Copy the files of `source` to <runDir>\memory-snapshot (lock files left out) and say what in it reaches an edit.
 * An Error, with nothing left behind, when the folder is missing, cannot be read, or holds nothing that reaches an
 * edit: the two arms would be the same.
 */
export function snapshotMemory(source: string, runDir: string): EvalMemory {
  if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error(`there is no memory folder at ${source}: nothing has been remembered yet, so memory on and memory off would be the same edit. Nothing was written.`);
  const facts = memoryFacts(source);
  if (facts.problems.length > 0) throw new Error(`the memory at ${source} could not be read (${facts.problems.join("; ")}). Nothing was written.`);
  if (facts.develop_preferences === 0 && facts.learned.length === 0) throw new Error(`the memory at ${source} holds nothing that reaches an edit (no preference told for editing, none learned), so memory on and memory off would be the same edit. Nothing was written.`);
  const snapshot = path.join(runDir, SNAPSHOT);
  mkdirSync(snapshot, { recursive: true });
  for (const name of readdirSync(source)) {
    const from = path.join(source, name);
    if (statSync(from).isFile() && !name.endsWith(".lock")) cpSync(from, path.join(snapshot, name));
  }
  return { source, snapshot, develop_preferences: facts.develop_preferences, learned: facts.learned };
}

/**
 * The memory folder of one edit, made anew (an edit tried again starts as the first try did): a copy of the snapshot
 * for memory "on", an empty folder for "off". Null when the arm names no memory: the engine reads its own.
 */
export function editMemoryDir(runDir: string, memory: EvalMemory | undefined, nn: string, slot: Slot, arm: Arm): string | null {
  if (arm.memory === undefined) return null;
  if (!memory) throw new Error("this run has memory arms and no memory snapshot in its run file");
  const dir = path.join(runDir, "memory", `${nn}${slot}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (arm.memory === "on") {
    if (!existsSync(memory.snapshot)) throw new Error(`the memory snapshot ${memory.snapshot} is gone; start a new run`);
    cpSync(memory.snapshot, dir, { recursive: true });
  }
  return dir;
}

/** The learned preferences the session started from, by the record its engine wrote into `dir`; null when the session has no record there. */
export function learnedIn(dir: string, sessionId: string | null): number | null {
  if (sessionId === null) return null;
  const line = new MemoryStore(dir).digest().find((l) => l.session_id === sessionId);
  return line ? (line.learned?.length ?? line.overlays.length) : null;
}

/** Take the run's log folder off the shared list of log folders, so that no later engine counts the run's edits as the photographer's; false when the list could not be written. */
export function keepOutOfRecord(logDir: string, folders: KnownLogFolders = new KnownLogFolders()): boolean {
  return folders.forget(logDir);
}
