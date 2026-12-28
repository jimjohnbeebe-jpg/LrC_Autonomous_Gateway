// The write journal (GitHub issue #309 group 4, decision D2 = A [stated: Jim, 2026-12-25]): which photos a batch call
// was to write, each write command before it is sent, and its answer, so that lr_get_write_status can tell after an
// interruption (a timeout, a lost bridge, an ended engine) what was done. One file of JSON lines beside last-start.json,
// appended line by line, so an engine that ends half way leaves everything up to its last command. Upstream keeps the
// like in the plugin and the catalog [upstream claim: Automaat/lightroom-mcp@c1cda03 OperationStatus.lua,
// BatchReceipt.lua]; we write nothing of it into the catalog.

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { lastStartPath } from "./last-start.js";

/** Calls kept when the file is tidied [inference: the figure]. */
export const KEEP_OPERATIONS = 100;

/** done, failed: Lightroom's answer. unanswered: the engine stopped waiting, so Lightroom may still have done it. */
const answered = z.enum(["done", "failed", "unanswered"]);
const failure = z.object({ uuid: z.string(), code: z.string() });
/** Issue #418: one rating, flag or label as the plugin read it before and after the write, in the plugin's own values; a label's text too. `after` is absent when it could not be read. */
const value = z.union([z.number(), z.string()]);
const mark = z.object({ uuid: z.string(), field: z.enum(["rating", "flag", "label"]), before: value, after: value.optional(), before_text: z.string().optional(), after_text: z.string().optional() });
const line = z.discriminatedUnion("t", [
  z.object({ t: z.literal("start"), op: z.string(), at: z.string(), engine: z.string(), tool: z.string(), args: z.unknown(), photos: z.array(z.string()), catalog: z.string().optional() }),
  z.object({ t: z.literal("sent"), op: z.string(), cmd: z.string(), name: z.string(), photos: z.array(z.string()) }),
  z.object({ t: z.literal("answer"), op: z.string(), cmd: z.string(), state: answered, code: z.string().optional(), marks: z.array(mark).optional(), late: z.literal(true).optional() }),
  z.object({ t: z.literal("end"), op: z.string(), at: z.string(), error: z.string().optional(), failed: z.array(failure), not_started: z.array(z.string()) }),
]);
type Line = z.infer<typeof line>;

export type Failure = z.infer<typeof failure>;
export type JournalMark = z.infer<typeof mark>;
/** `state` "sent": no answer was recorded, for the engine ended first or still waits. */
export type JournalCommand = { cmd: string; name: string; photos: string[]; state: "sent" | z.infer<typeof answered>; code?: string | undefined; marks?: JournalMark[] | undefined; /** Its answer never came; what became of it was told later (settle). */ late?: true };
export type JournalEnd = { at: string; error?: string | undefined; failed: Failure[]; not_started: string[] };
export type JournalOperation = { op: string; at: string; engine: string; tool: string; args: unknown; photos: string[]; /** The open catalog's file; absent from calls before issue #418. */ catalog?: string | undefined; commands: JournalCommand[]; end: JournalEnd | null };

/** %LOCALAPPDATA%\LrC-AVG\writes.jsonl. */
export const writeJournalPath = (env: NodeJS.ProcessEnv = process.env): string => path.join(path.dirname(lastStartPath(env)), "writes.jsonl");

/** The file's lines as calls, oldest first. A line that cannot be read (cut off by a crash) is passed over. */
export function foldJournal(text: string): JournalOperation[] {
  const ops = new Map<string, JournalOperation>();
  for (const raw of text.split("\n")) {
    let l: Line;
    try {
      l = line.parse(JSON.parse(raw));
    } catch {
      continue;
    }
    if (l.t === "start") {
      ops.set(l.op, { op: l.op, at: l.at, engine: l.engine, tool: l.tool, args: l.args, photos: l.photos, catalog: l.catalog, commands: [], end: null });
      continue;
    }
    const op = ops.get(l.op);
    if (!op) continue;
    if (l.t === "sent") op.commands.push({ cmd: l.cmd, name: l.name, photos: l.photos, state: "sent" });
    else if (l.t === "end") op.end = { at: l.at, error: l.error, failed: l.failed, not_started: l.not_started };
    else {
      const c = op.commands.find((x) => x.cmd === l.cmd);
      if (c && (l.late || c.state === "unanswered")) c.late = true;
      if (c) [c.state, c.code, c.marks] = [l.state, l.code, l.marks ?? c.marks];
    }
  }
  return [...ops.values()];
}

/** One call being written down; its first line is written with its first command, so a call that writes nothing leaves none. */
export class JournalWriter {
  readonly op = randomUUID();
  private started = false;
  private readonly add: (l: Line) => void;
  private readonly start: () => Line;

  constructor(add: (l: Line) => void, start: (op: string) => Line) {
    this.add = add;
    this.start = () => start(this.op);
  }

  sent(cmd: string, name: string, photos: string[]): void {
    if (!this.started) this.add(this.start());
    this.started = true;
    this.add({ t: "sent", op: this.op, cmd, name, photos });
  }

  answer(cmd: string, state: z.infer<typeof answered>, code?: string, marks: JournalMark[] = []): void {
    this.add({ t: "answer", op: this.op, cmd, state, ...(code !== undefined ? { code } : {}), ...(marks.length > 0 ? { marks } : {}) });
  }

  /** Whether the call sent a command that writes, so that it is in the journal under `op`. */
  get written(): boolean {
    return this.started;
  }

  end(at: string, end: Omit<JournalEnd, "at">): void {
    if (this.started) this.add({ t: "end", op: this.op, at, ...end });
  }
}

export class WriteJournal {
  /** This engine run: a call of another run without an end was cut off. */
  readonly engine = randomUUID();
  readonly file: string;
  /** The calls of this run that have not ended. */
  readonly running = new Set<string>();
  private readonly warn: (message: string) => void;
  private warned = false;

  constructor(file: string = writeJournalPath(), warn: (message: string) => void = (m) => console.error(m)) {
    this.file = file;
    this.warn = warn;
  }

  begin(tool: string, args: unknown, photos: string[], at: string, catalog: () => string | undefined = () => undefined): JournalWriter {
    return new JournalWriter((l) => this.append(l), (op) => {
      const file = catalog();
      return { t: "start", op, at, engine: this.engine, tool, args, photos, ...(file !== undefined ? { catalog: file } : {}) };
    });
  }

  /** What the plugin told later about a command that got no answer. */
  settle(op: string, cmd: string, state: "done" | "failed", code?: string): void {
    this.append({ t: "answer", op, cmd, state, late: true, ...(code !== undefined ? { code } : {}) });
  }

  read(): JournalOperation[] {
    try {
      return foldJournal(readFileSync(this.file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  /** Keeps the newest KEEP_OPERATIONS calls. Only while this engine holds the bridge lock (main.ts): no other engine writes then. */
  tidy(): void {
    try {
      const keep = this.read();
      if (keep.length <= KEEP_OPERATIONS) return;
      const ids = new Set(keep.slice(-KEEP_OPERATIONS).map((o) => o.op));
      const lines = readFileSync(this.file, "utf8").split("\n").filter((l) => ids.has(/"op":"([^"]+)"/.exec(l)?.[1] ?? ""));
      writeFileSync(`${this.file}.tmp`, lines.join("\n") + "\n");
      renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      this.failed(err);
    }
  }

  /** A failed write is reported once on stderr and never fails the tool call. */
  private append(l: Line): void {
    if (l.t === "start") this.running.add(l.op);
    if (l.t === "end") this.running.delete(l.op);
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      // A call starts on a line of its own: a crash may have left the file without its last line break.
      appendFileSync(this.file, (l.t === "start" ? "\n" : "") + JSON.stringify(l) + "\n");
    } catch (err) {
      this.failed(err);
    }
  }

  private failed(err: unknown): void {
    if (!this.warned) this.warn(`[lrc-avg] cannot write ${this.file}: ${(err as Error).message}`);
    this.warned = true;
  }
}
