// The MCP server: lists the engine's tools (tools.ts; their definitions are the defs-*.ts modules,
// one per group), validates each call's arguments with zod (rule 01-stack) and turns results into
// MCP content. A result is an `image` block (the preview, when there is one) followed by a `text`
// block with the JSON payload, the order the S3 spike used [handle: spikes\S3\server.ts]; a failure,
// invalid arguments included, is `isError` with {ok: false, error: {code, message, recoverable}}
// (PRD NFR-7), and every call, a rejected one included, is in the tool log. In Claude Desktop the
// image shows only inside the expanded tool-call box (Phase 0, P-04) [handle: docs\reports\phase0\S3.md].
//
// This uses the SDK's low-level Server, as Automaat does [upstream claim:
// vendor\automaat\server\src\create-server.ts:18-32], not McpServer: McpServer validates arguments
// itself and answers a failure with its own plain-text error before the tool handler runs
// [handle: node_modules\@modelcontextprotocol\server\dist\mcp-oHn3ureC.mjs:1608-1615, 1638-1642, SDK 2.4.0;
// v1: node_modules\@modelcontextprotocol\sdk\dist\esm\server\mcp.js:125, 141, 166-178, SDK 1.30.1],
// so neither the error shape nor the log would cover it (Greptile, PR #17). SDK 2.4.0 marks Server
// @deprecated in favour of McpServer, "only use Server for advanced use cases" [handle:
// node_modules\@modelcontextprotocol\server\dist\mcp-BCJHyo7l.d.mts:2939]; this is one (issue #208).
// The call's context is the handler's second argument: ctx.mcpReq.signal aborts when the client cancels
// or the transport closes, and ctx.mcpReq.notify sends a notification tied to the request [handle:
// node_modules\@modelcontextprotocol\server\dist\mcp-BCJHyo7l.d.mts:2183, 2204 and src-DdvbAHrR.mjs:6348-6351,
// 6427-6436, 6510-6531, SDK 2.4.0]; in SDK 1.x they were extra.signal and extra.sendNotification.
// A call whose request carries a progressToken gets notifications/progress while it runs (withProgress;
// GitHub issue #59, PR C step 2d: an AI mask's wait may take minutes).
// Issue #155: each call runs in its context with the client's clientInfo from the handshake (R1), the
// rejected ones included, and answers within the call deadline (deadline.ts, R3): a run still busy
// then answers `pending`, and its progress notifications stop with that answer.

import { Server, type CallToolResult, type Tool } from "@modelcontextprotocol/server";
import { z } from "zod";
import { withCallContext } from "./call-context.js";
import { clientIdentity } from "./client-info.js";
import { createDeadline } from "./deadline.js";
import { AUDIT_DEFS } from "./defs-audit.js";
import { CATALOG_DEFS } from "./defs-catalog.js";
import { METADATA_DEFS } from "./defs-metadata.js";
import { FILE_DEFS } from "./defs-files.js";
import { DELIVERY_DEFS } from "./defs-delivery.js";
import { CONTEXT_DEFS } from "./defs-context.js";
import { CULLING_DEFS } from "./defs-culling.js";
import { SIDECAR_DEFS } from "./defs-sidecar.js";
import { DEVELOP_DEFS } from "./defs-develop.js";
import { PANEL_DEFS } from "./defs-develop-panels.js";
import { EDIT_IN_DEFS } from "./defs-edit-in.js";
import { ENHANCE_DEFS } from "./defs-enhance.js";
import { DEVELOP_BATCH_DEFS } from "./defs-develop-batch.js";
import { HELP_DEFS, INSTRUCTIONS } from "./defs-help.js";
import { INSPECT_MASK_DEFS } from "./defs-inspect-mask.js";
import { INTENT_DEFS } from "./defs-intents.js";
import { MEMORY_DEFS } from "./defs-memory.js";
import { LOCK_DEFS } from "./defs-locks.js";
import { MASK_DEFS } from "./defs-masks.js";
import { ORGANIZE_DEFS } from "./defs-organize.js";
import { PEOPLE_DEFS } from "./defs-people.js";
import { PHOTO_DEFS } from "./defs-photos.js";
import { AI_METADATA_DEFS } from "./defs-ai-metadata.js";
import { UNDO_MARK_DEFS } from "./defs-undo-marks.js";
import { PROPAGATION_DEFS } from "./defs-propagation.js";
import { PRESET_DEFS } from "./defs-presets.js";
import { SPOT_DEFS } from "./defs-spots.js";
import { EXPORT_CHECK_DEFS } from "./defs-export-check.js";
import { SCENE_DEFS } from "./defs-scenes.js";
import { SYNC_SCENE_DEFS } from "./defs-sync-scenes.js";
import { REVIEW_DEFS } from "./defs-review.js";
import { SESSION_DEFS } from "./defs-session.js";
import type { ToolDef } from "./defs-shared.js";
import { ToolError, toToolError } from "./errors.js";
import { getPrompt, listPrompts } from "./prompts.js";
import { PROFILE_ENV, READ_ONLY_ENV, isReadOnly, profileDefs, profileWith, readOnlyMode, toolProfile } from "./profiles.js";
import { capImage } from "./image-cap.js";
import { hiddenTools } from "./lightroom-support.js";
import type { Tools } from "./tools.js";
import type { ToolOutput } from "./tools-shared.js";
import { ENGINE_VERSION } from "./version.js";

/** Every registered tool, the tool groups in the order the server lists them; the profile in force (profiles.ts) lists all or some. */
export const TOOL_DEFS: ToolDef[] = [...HELP_DEFS, ...CONTEXT_DEFS, ...SESSION_DEFS, ...REVIEW_DEFS, ...MASK_DEFS, ...INTENT_DEFS, ...MEMORY_DEFS, ...PROPAGATION_DEFS, ...PRESET_DEFS, ...CATALOG_DEFS, ...METADATA_DEFS, ...FILE_DEFS, ...DEVELOP_DEFS, ...PANEL_DEFS, ...ENHANCE_DEFS, ...SPOT_DEFS, ...PEOPLE_DEFS, ...ORGANIZE_DEFS, ...AI_METADATA_DEFS, ...UNDO_MARK_DEFS, ...LOCK_DEFS, ...PHOTO_DEFS, ...DEVELOP_BATCH_DEFS, ...INSPECT_MASK_DEFS, ...CULLING_DEFS, ...SCENE_DEFS, ...SYNC_SCENE_DEFS, ...EXPORT_CHECK_DEFS, ...DELIVERY_DEFS, ...EDIT_IN_DEFS, ...AUDIT_DEFS, ...SIDECAR_DEFS];

/** The advertised JSON Schema of a tool's arguments, from the same zod schema that validates them. */
function inputSchema(schema: z.ZodObject): Tool["inputSchema"] {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  return { ...json, type: "object" } as Tool["inputSchema"];
}

function errorResult(error: ToolError): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ ok: false, error: error.body() }) }] };
}

/** A tool's output as MCP content; an image over the cap is reduced and flagged (image-cap.ts, issue #78). Exported for tests. */
export async function respond(fn: () => Promise<ToolOutput>): Promise<CallToolResult> {
  try {
    const out = await fn();
    const content: CallToolResult["content"] = [];
    let json = out.json;
    if (out.image) {
      const capped = await capImage(out.image);
      if (capped.reduced) json = { ...json, image_reduced: capped.reduced };
      content.push({ type: "image", data: capped.image.toString("base64"), mimeType: "image/jpeg" });
    }
    content.push({ type: "text", text: JSON.stringify(json) });
    return { content };
  } catch (err) {
    return errorResult(toToolError(err));
  }
}

/**
 * How often a call that asked for progress (a progressToken) gets notifications/progress while it runs
 * [inference: often enough to show an AI mask's wait of up to 5 minutes, session\ai-update.ts]. Claude
 * Desktop sends no token, so this never runs there: 194 of 194 calls logged progress_token false [handle:
 * docs\reports\phase8.5\desktop-call-limit.md, Observed]. It stays for clients that send one.
 */
const PROGRESS_MS = 10_000;

type Notify = (n: { method: "notifications/progress"; params: { progressToken: string | number; progress: number; message?: string } }) => Promise<void>;

/** Run `fn`, sending notifications/progress every `everyMs` (with the session's HUD note as message) when the client gave a token. */
async function withProgress<T>(token: string | number | undefined, notify: Notify, note: () => string | null, everyMs: number, fn: () => Promise<T>): Promise<T> {
  if (token === undefined) return fn();
  let progress = 0;
  const timer = setInterval(() => {
    const message = note();
    notify({ method: "notifications/progress", params: { progressToken: token, progress: ++progress, ...(message ? { message } : {}) } }).catch(() => undefined);
  }, everyMs);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

/**
 * tools/list: `defs` without the whole tools this Lightroom is too old for (issue #394), from the last known version until
 * the bridge connects. When connecting changes the answer, a client that has asked is told (list_changed) and may ask again.
 * A tool left out can still be called: its answer then names the version it needs (tools-shared.ts run()).
 */
function serveToolList(server: Server, tools: Tools, defs: ToolDef[]): void {
  // `?.`: some tests pass stub Tools.
  const current = (): ToolDef[] => {
    const hidden = hiddenTools(tools.lightroomVersion?.());
    return defs.filter((d) => !hidden.has(d.name));
  };
  let told: number | null = null;
  server.setRequestHandler("tools/list", () => {
    const list = current();
    told = list.length;
    return { tools: list.map((d) => ({ name: d.name, title: d.title, description: d.description, inputSchema: inputSchema(d.schema), annotations: d.annotations })) };
  });
  tools.onConnected?.(() => {
    const now = current().length; // a newer Lightroom only ever adds tools, so an equal count is an equal list
    if (told === null || now === told) return;
    told = now;
    server.sendToolListChanged().catch(() => undefined);
  });
}

/** The tools that only ask how things stand: a call of one leaves a pending read's result where it is (deadline.ts comment (a)). */
const ASKS_ONLY = new Set(["lr_get_write_status", "lr_help"]);

export function createServer(tools: Tools, options: { progressMs?: number; deadlineMs?: number } = {}): Server {
  // `instructions` go out in the initialize result: OpenCode appends them to its prompt [handle:
  // https://github.com/anomalyco/opencode/issues/39574]; how Claude Desktop and Claude Code use them is [unverified].
  const server = new Server({ name: "lrc-avg", version: ENGINE_VERSION }, { capabilities: { tools: { listChanged: true }, prompts: {} }, instructions: INSTRUCTIONS });
  const profile = toolProfile().name;
  const readOnly = readOnlyMode();
  const defs = profileDefs(TOOL_DEFS, profile, readOnly);
  const byName = new Map(defs.map((d) => [d.name, d]));
  const deadline = createDeadline({ ...(options.deadlineMs !== undefined ? { ms: options.deadlineMs } : {}), readOnly: (t) => byName.get(t)?.annotations?.readOnlyHint === true, asksOnly: (t) => ASKS_ONLY.has(t), activity: () => tools.activity?.(), log: (t, a, p) => tools.recordPending(t, a, p) });
  tools.watchCalls?.(() => deadline.calls());

  serveToolList(server, tools, defs);

  // One prompt per intent, read from the library on each call (prompts.ts). `looks` is absent on the stub Tools some tests pass.
  const looks = () => tools.looks?.() ?? [];
  server.setRequestHandler("prompts/list", () => ({ prompts: listPrompts(looks()) }));
  server.setRequestHandler("prompts/get", (request) => getPrompt(request.params.name, request.params.arguments, looks()));

  server.setRequestHandler("tools/call", (request, ctx) => {
    const { name } = request.params;
    const args: unknown = request.params.arguments ?? {};
    const progress = { token: request.params._meta?.progressToken, ms: options.progressMs ?? PROGRESS_MS };
    const context = { progressToken: progress.token !== undefined, client: clientIdentity(server.getClientVersion()), signal: ctx.mcpReq.signal };
    const def = byName.get(name);
    return withCallContext({ ...context, ...(def && !isReadOnly(def) ? { changes: name } : {}) }, async () => {
      if (!def) {
        const known = TOOL_DEFS.find((d) => d.name === name);
        if (known && readOnly && !isReadOnly(known)) {
          const error = new ToolError("READ_ONLY_MODE", `${name} is refused: LrC-AVG runs in read-only mode, so it changes, exports and saves nothing. Nothing was sent to Lightroom. The user turns it off by removing ${READ_ONLY_ENV} from this server's config and restarting the app.`, false);
          tools.recordRejected(name, args, error);
          return errorResult(error);
        }
        const hidden = known ? ` ${name} is in the full profile, not in "${profile}": ${PROFILE_ENV}=full in this server's config turns it on, or ${PROFILE_ENV}=${profileWith(known, profile)} to add its group.` : "";
        const error = new ToolError("UNKNOWN_TOOL", `There is no tool named "${name}" (tools: ${[...byName.keys()].join(", ")}).${hidden}`, false);
        tools.recordRejected(name, args, error);
        return errorResult(error);
      }
      const parsed = def.schema.safeParse(args);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.length ? i.path.join(".") : "arguments"}: ${i.message}`).join("; ");
        const error = new ToolError("INVALID_ARGUMENTS", `Invalid arguments for ${name}: ${issues}`, false);
        tools.recordRejected(name, args, error);
        return errorResult(error);
      }
      const run = () => respond(async () => {
        const out = await def.run(tools, parsed.data as Record<string, unknown>);
        // Issue #482: the user's stated preferences for this kind of work (memory-notes.ts). Absent on the stub Tools some tests pass.
        return def.name !== "lr_help" && typeof tools.addMemory === "function" ? tools.addMemory(def, out, parsed.data as Record<string, unknown>) : out;
      });
      return withProgress(progress.token, (n) => ctx.mcpReq.notify(n), () => tools.progressNote(), progress.ms, () => deadline(name, parsed.data, run, ctx.mcpReq.signal));
    });
  });

  return server;
}
