// What the tool log records about the MCP request behind a call (GitHub issue #136): whether the
// client sent a progressToken, and (issue #155 R1) which client sent it. The server enters the context
// where the request is visible (server.ts) and the tool log reads it (tools-shared.ts run). It is per
// call, not a shared field, because calls overlap: Claude Desktop sent request id 14 while id 13 was
// still pending [handle: docs\reports\phase8.5\desktop-call-limit.md]. AsyncLocalStorage carries the
// value across the call's awaits [handle: https://nodejs.org/api/async_context.html#class-asynclocalstorage].

import { AsyncLocalStorage } from "node:async_hooks";
import type { ClientIdentity } from "../log/index.js";

/** `signal` (issue #216): aborted when the client cancels the call or the transport closes (server.ts, ctx.mcpReq.signal). */
export type CallContext = { progressToken: boolean; /** The tool's name, when it can change something (server.ts, no readOnlyHint). */ changes?: string; client?: ClientIdentity | null; signal?: AbortSignal };

const store = new AsyncLocalStorage<CallContext>();

/** Run one tool call inside its context. */
export function withCallContext<T>(context: CallContext, fn: () => T): T {
  return store.run(context, fn);
}

/** The tool-log fields of the current call; none outside a call (tests that call Tools directly). */
export function callLogFields(): { progress_token?: boolean; client?: { name: string; version: string } } {
  const context = store.getStore();
  if (!context) return {};
  const client = context.client;
  return { progress_token: context.progressToken, ...(client ? { client: { name: client.name, version: client.version } } : {}) };
}

/** The current call's tool when it can change something; null for one that only reads, and outside a call. */
export const callChanges = (): string | null => store.getStore()?.changes ?? null;

/** Clock and budget of a batch tool's call, injectable for the tests. */
export type Budget = { now: () => number; ms: number };

/** True once the current call was cancelled; a batch tool checks it between photos. False outside a call. */
export function callCancelled(): boolean {
  return store.getStore()?.signal?.aborted === true;
}

/** The client of the current call; null outside a call or when it sent no usable clientInfo. */
export function callClient(): ClientIdentity | null {
  return store.getStore()?.client ?? null;
}
