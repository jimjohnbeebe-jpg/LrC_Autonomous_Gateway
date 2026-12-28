// lr_get_write_status (GitHub issue #309 group 4, decision D2 = A [stated: Jim, 2026-12-25]): how the last calls that wrote
// to named photos went, photo by photo, from the write journal (log\write-journal.ts); for a command that got no answer it
// asks the plugin (Writes.lua), which may have finished it since. It writes nothing in Lightroom and never waits for a running call.
// It also says how things stand now (issue #402): whether Lightroom is connected, what it is working on and for how long, which
// tool calls still run or have a result waiting, and whether the engine on disk is another one than this.
//
// A photo is `done` only when nothing speaks against it. When a call did not end by itself, the photo it was at goes to
// `check` even if every command so far was answered, since the tool may have had more to send for it.

import type { EngineChange, Failure, JournalCommand, JournalOperation } from "../log/index.js";
import { activityOf, type Activity } from "./activity.js";
import type { RunningCall } from "./deadline.js";
import { TIMED_OUT, within } from "./deadline.js";
import { ToolError, toToolError } from "./errors.js";
import { run, type ToolContext, type ToolOutput } from "./tools-shared.js";
import { problemOf } from "./write-record.js";

export const DEFAULT_LISTED = 5;
export const MAX_LISTED = 20;
/** For the connection and for the plugin's answer, each: the journal answers without Lightroom too, within 3 s (issue #402). */
const ASK_MS = 2000;
/** What a connection made late leaves for the question itself [inference: the figure]. */
const ASK_AT_LEAST_MS = 500;
/** The plugin's own limit, Writes.lua MAX_IDS. */
const MAX_ASKED = 200;
/** Longer arguments are left out of the answer [inference: the figure]. */
const MAX_ARGS_CHARS = 20_000;

export type WriteStatusArgs = { operation_id?: string | undefined; limit?: number | undefined };
type Known = { state: "running" | "done" | "failed"; code?: string | undefined };
export type PhotoStates = { done: string[]; failed: Failure[]; check: Array<{ uuid: string; why: string }>; not_started: string[]; passed_over: string[]; no_write: string[] };
/** problemOf's word for a photo that kept its own mark (issue #404, Marks.lua): not written, and no failure. */
const PASSED_OVER = "ALREADY_MARKED";

const open = (c: JournalCommand): boolean => c.state === "sent" || c.state === "unanswered";

/** Where each photo of a call stands. `known`: what the plugin said of the commands without an answer. */
export function photoStates(o: JournalOperation, running: boolean, known: ReadonlyMap<string, Known>): PhotoStates {
  const out: PhotoStates = { done: [], failed: [], check: [], not_started: [], passed_over: [], no_write: [] };
  const told = new Map(o.end?.failed.map((f) => [f.uuid, f.code]));
  const finished = o.end !== null && o.end.error === undefined;
  const left = new Set(o.end?.not_started);
  const last = new Set(o.commands.at(-1)?.photos);
  for (const uuid of new Set([...o.photos, ...o.commands.flatMap((c) => c.photos), ...left])) {
    const mine = o.commands.filter((c) => c.photos.includes(uuid)).map((c) => ({ ...c, ...(open(c) ? { state: known.get(c.cmd)?.state ?? c.state, code: known.get(c.cmd)?.code } : {}) }));
    const at = mine.find((c) => c.state === "running" || c.state === "sent" || c.state === "unanswered");
    const bad = mine.find((c) => c.state === "failed");
    const code = told.get(uuid) ?? bad?.code ?? (bad ? "FAILED" : undefined);
    if (at) out.check.push({ uuid, why: at.state === "running" || running ? `Lightroom is still working on ${at.name}.` : `No answer to ${at.name} is known: Lightroom may or may not have done it.` });
    else if (code === PASSED_OVER) out.passed_over.push(uuid);
    else if (code !== undefined) out.failed.push({ uuid, code });
    else if (mine.length === 0) out[finished && !left.has(uuid) ? "no_write" : "not_started"].push(uuid);
    else if (!finished && last.has(uuid)) out.check.push({ uuid, why: running ? "The call is at this photo now." : `Lightroom did ${mine.at(-1)?.name}, but the call stopped at this photo and may have had more to do for it.` });
    else out.done.push(uuid);
  }
  return out;
}

type Now = Omit<Activity, "lightroom"> & { lightroom: Activity["lightroom"] | "used_by_another_app"; calls: Array<Omit<RunningCall, "answered_pending">>; engine_changed?: EngineChange };

/** How things stand now; `failed`: why Lightroom could not be reached. No photo or file names (issue #402). */
function nowOf(ctx: ToolContext, failed: string | undefined): Now {
  const activity = activityOf(ctx.deps.client);
  const changed = ctx.deps.engineChange?.();
  return {
    lightroom: failed === "ENGINE_BUSY" ? "used_by_another_app" : activity.lightroom,
    running: activity.running,
    calls: ctx.calls().filter((c) => c.tool !== "lr_get_write_status").map(({ tool, seconds, state }) => ({ tool, seconds, state })),
    ...(changed ? { engine_changed: changed } : {}),
  };
}

/** Connects when it can; the error's code when it cannot. */
async function connect(ctx: ToolContext): Promise<string | undefined> {
  const code = await within(ctx.deps.ensureBridge(ASK_MS).then(() => undefined, (err: unknown) => toToolError(err).code), ASK_MS);
  return code === TIMED_OUT ? "BRIDGE_DISCONNECTED" : code;
}

const notAsked = (code: string): string => `Lightroom could not be asked about the commands without an answer (${code}): they are under \`check\`. Call again when Lightroom is connected.`;
const BUSY = "Lightroom did not answer within 2 seconds (it may be busy: see `now`), so the commands without an answer are under `check`. Call again later.";

/** What the plugin remembers of these calls' open commands; answers it gives for good go into the journal. `failed`: as nowOf's. */
async function ask(ctx: ToolContext, ops: readonly JournalOperation[], failed: string | undefined): Promise<{ known: Map<string, Known>; notice?: string }> {
  const waiting = new Map(ops.flatMap((o) => o.commands.filter(open).map((c) => [c.cmd, o.op] as const)).slice(-MAX_ASKED));
  const known = new Map<string, Known>();
  if (waiting.size === 0) return { known };
  if (failed !== undefined) return { known, notice: notAsked(failed) };
  try {
    for (const c of (await ctx.deps.client.request("write_status", { ids: [...waiting.keys()] }, { timeoutMs: ASK_MS })).commands) {
      const code = c.state === "failed" ? (c.code ?? "FAILED") : c.state === "answered" ? problemOf(c) : undefined;
      const state = c.state === "running" ? "running" : code !== undefined ? "failed" : "done";
      known.set(c.id, { state, code });
      if (state !== "running") ctx.deps.journal?.settle(waiting.get(c.id) as string, c.id, state, code);
    }
    return { known };
  } catch (err) {
    return { known, notice: notAsked(toToolError(err).code) };
  }
}

/** partial: ended in order with photos left, time being up (issue #329). interrupted: the engine that ran it is gone, or, when Lightroom cannot be reached, may be another client's that still runs. */
const stateOf = (o: JournalOperation, running: boolean): string => (running ? "running" : o.end === null ? "interrupted" : o.end.error !== undefined ? "stopped" : o.end.not_started.length > 0 ? "partial" : "finished");

function head(ctx: ToolContext, o: JournalOperation): { id: string; tool: string; started: string; state: string; error?: string } {
  return { id: o.op, tool: o.tool, started: o.at, state: stateOf(o, ctx.deps.journal?.running.has(o.op) === true), ...(o.end?.error !== undefined ? { error: o.end.error } : {}) };
}

export function getWriteStatus(ctx: ToolContext, args: WriteStatusArgs): Promise<ToolOutput> {
  return run(ctx, "lr_get_write_status", args, async () => {
    const { journal } = ctx.deps;
    if (!journal) throw new ToolError("INTERNAL_ERROR", "This engine was started without a write journal.", false);
    let all = journal.read().reverse();
    let ops = args.operation_id === undefined ? all.slice(0, args.limit ?? DEFAULT_LISTED) : all.filter((o) => o.op === args.operation_id);
    if (args.operation_id !== undefined && ops.length === 0) throw new ToolError("UNKNOWN_OPERATION", "No call with this operation_id is kept. Call lr_get_write_status without it for the latest ones.", false);
    // Before asking for anything: that wait would otherwise show as the command that runs.
    const start = performance.now();
    const failed = await connect(ctx);
    const now = nowOf(ctx, failed);
    // A request waits out a pause of the plugin (bridge\client.ts, waitOutPause), which can be long: this answer does not. One
    // that comes later still goes into the journal, for the next call.
    const asking = await within(ask(ctx, ops, failed), Math.max(ASK_AT_LEAST_MS, ASK_MS - (performance.now() - start)));
    const { known, notice } = asking === TIMED_OUT ? { known: new Map<string, Known>(), notice: BUSY } : asking;
    // Read again: a running call went on, or ended, while Lightroom was asked, and `running` below is of now.
    const asked = new Set(ops.map((o) => o.op));
    all = journal.read().reverse();
    ops = all.filter((o) => asked.has(o.op));
    const states = ops.map((o) => ({ o, head: head(ctx, o), photos: photoStates(o, journal.running.has(o.op), known) }));
    const notes = notice !== undefined ? { notice } : {};
    const one = args.operation_id !== undefined ? states[0] : undefined;
    if (one) {
      const { id, ...rest } = one.head;
      const small = JSON.stringify(one.o.args).length <= MAX_ARGS_CHARS;
      return { json: { ok: true, operation_id: id, ...rest, ...one.photos, ...(small ? { args: one.o.args } : { args_left_out: true }), now, ...notes }, log: { state: rest.state } };
    }
    const operations = states.map(({ head: { id, ...rest }, photos }) => ({ operation_id: id, ...rest, counts: Object.fromEntries(Object.entries(photos).map(([k, v]) => [k, v.length])) }));
    return { json: { ok: true, operations, has_more: all.length > ops.length, now, ...notes }, log: { listed: operations.length } };
  });
}
