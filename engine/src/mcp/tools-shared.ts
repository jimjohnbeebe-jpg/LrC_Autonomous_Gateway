// What the tool groups share (tools.ts has the list of groups): the dependencies, the state of one
// engine run (the session manager, the HUD, the last render, the write count), the preview settings,
// and the helpers every tool uses: run (tool log and bridge-gate bracketing), render, and the guards.
// The HUD (PHASE5_PLAN row 5, hud\) comes with the session manager: its updates follow the session
// loop, and its events act on the open session.

import { randomUUID } from "node:crypto";
import { pluginVersionAtLeast, type BridgeClient } from "../bridge/index.js";
import { Deck, DeckMenu, HudEvents, HudFanOut, HudLauncher, HudPublisher, type DeckDeps } from "../hud/index.js";
import type { IntentLibrary } from "../intents/index.js";
import type { EngineChange, ToolLog, WriteJournal } from "../log/index.js";
import type { Metrics, Region } from "../metrics/index.js";
import type { PresetRoot } from "../library/index.js";
import type { ParamMap, PresetFormat, SdkSettings } from "../params/index.js";
import type { PreviewRequest, PreviewService, RenderedPreview } from "../preview/index.js";
import { SessionManager, endedError } from "../session/index.js";
import type { MemoryStore } from "../memory/index.js";
import type { KnownLogFolders, PageSettings } from "../settings/index.js";
import { callLogFields } from "./call-context.js";
import { guardedBridge } from "./catalog-guard.js";
import type { RunningCall } from "./deadline.js";
import { collectionPhotos } from "./collection-find.js";
import { ToolError, toToolError } from "./errors.js";
import { featuresNeeded, refuseUnsupported } from "./lightroom-support.js";
import { observeCommand, photosOf, recordWrites } from "./write-record.js";

/**
 * Preview long edge and JPEG quality outside a session: PRD section 6.2 defaults and range. A session
 * takes the settings page's (settings\session.ts); AVG-006 has the engine read the page at session start.
 */
export const DEFAULT_LONG_EDGE = 1600;
export const MIN_LONG_EDGE = 800;
export const MAX_LONG_EDGE = 1920;
export const PREVIEW_QUALITY = 75;
/**
 * The largest export the engine asks for (a region crop, a session's measure_long_edge): the plugin
 * refuses a long edge above 4096 [handle: plugin\LrC-AVG.lrplugin\Preview.lua:31, Preview.MAX_LONG_EDGE].
 */
export const EXPORT_MAX_LONG_EDGE = 4096;

export type ToolOutput = {
  json: Record<string, unknown>;
  image?: Buffer;
  /** What the tool log records for this call, beyond the tool name, arguments and outcome. */
  log?: Record<string, unknown>;
};

export type LastRender = {
  uuid: string;
  preview_hash: string;
  rendered_at: string;
  width: number;
  height: number;
  metrics: Metrics;
};

export type ToolsDeps = {
  client: BridgeClient;
  map: ParamMap;
  previews: PreviewService;
  /** The intent library (Phase 3); the intent and session tools refuse without it. */
  intents?: IntentLibrary;
  /**
   * The folder of the session logs and recipes (log\session-log.ts), or a function giving it at each
   * use (settings\folders.ts); the session tools refuse without it.
   */
  sessionLogDir?: string | (() => string);
  /**
   * The settings page (PHASE5_PLAN row 3): lr_begin_session, the intent tools, lr_get_session_log
   * and lr_sync_series read it through this. Absent, a session reads get_prefs directly and the
   * folders never change.
   */
  settings?: PageSettings;
  /** The memory folder (memory\store.ts; issue #482): the memory tools refuse without it, and no result carries a `memory` field. */
  memory?: MemoryStore;
  /** Takes the sessions that ended since the last sweep into the memory's digest (main.ts). */
  sweepMemory?: () => void;
  /** The log folders sessions were written to (settings\log-folders.ts); only the current folder is searched without it. */
  logFolders?: KnownLogFolders;
  /** The plugin's export folder (library\files.ts defaultExportDir when absent); lr_export_photos moves files only from inside it. */
  exportDir?: string;
  /** Where lr_export_photos puts its export records (export-record.ts defaultRecordDir when absent). */
  exportRecordDir?: string;
  /** Where lr_export_photos looks for export presets (library\export-presets.ts exportPresetRoots when absent). */
  exportPresetRoots?: readonly PresetRoot[];
  /** Lightroom's preset folder (presets\folder.ts defaultPresetDir); lr_create_preset_from_active refuses without it. */
  presetDir?: string | undefined;
  /** How preset files are written; the pinned format (params\preset-format.lrc15.json) when absent. */
  presetFormat?: PresetFormat;
  engineVersion?: string;
  /** Resolves when the bridge is connected (bridge-gate.ts), or throws; `waitMs` shortens the wait. */
  ensureBridge: (waitMs?: number) => Promise<void>;
  /** The Lightroom version of the last run, for tools/list before the bridge connects (bridge\endpoint.ts readStatusLrcVersion). */
  lastLightroom?: () => string | undefined;
  log?: ToolLog;
  /** Where the writes of a batch are put down for lr_get_write_status; not at all without it. */
  journal?: WriteJournal;
  /** What to tell when the engine on disk is another one than this (log\build-on-disk.ts); null when it is the same. */
  engineChange?: () => EngineChange | null;
  /** History names are "<prefix> set <n>"; they must start with "AVG " (PRD FR-4.4, C-7). */
  historyPrefix?: string;
  /** Called when a tool call begins and ends (the gate's idle release, bridge-gate.ts). */
  onCallStart?: () => void;
  onCallEnd?: () => void;
  /** Lets the plugin be silent for a session's SESSION_SILENCE_MS over the next SESSION_SILENCE_MS, outside a session (main.ts; issue #226). */
  allowQuiet?: () => void;
  now?: () => Date;
  /** false: no HUD updates and no HUD events (PHASE5_PLAN row 5); on by default. */
  hud?: boolean;
  /**
   * The Deck (Phase 7 row 3, hud\deck.ts): with it, the HUD channel exists (main.ts opens it with the
   * bridge lock) and each state goes to the Deck too (hud\sinks.ts). Absent: the classic HUD only.
   */
  deck?: DeckDeps;
  /**
   * How long lr_step waits for an approval (session\approval.ts APPROVAL_WAIT_MS when absent). For the
   * tests only: the MCP server and the checks leave it unset (PHASE5_PLAN row 7, decision D3).
   */
  approvalWaitMs?: number;
};

/** One engine run's tools: their dependencies and state, passed to every tool function. */
export type ToolContext = {
  /** `ensureBridge` also refuses a tool that can change something while a catalog is open that is not approved (catalog-guard.ts). */
  readonly deps: ToolsDeps;
  /** `ensureBridge` as given, for what only needs the connection. */
  readonly connect: ToolsDeps["ensureBridge"];
  readonly historyPrefix: string;
  readonly now: () => Date;
  /** Null when the engine was started without intents or a log folder. */
  sessions: SessionManager | null;
  /** Writes by setSettings (tools-write.ts), for its History names. */
  writes: number;
  /** The last preview this engine rendered, if any. */
  last: LastRender | null;
  /** The HUD's updates (null without sessions or with `hud: false`). */
  hud: HudPublisher | null;
  /** The Deck and its channel (null without `deck` or without the HUD). */
  deck: Deck | null;
  /** This engine's last lr_set_develop_settings write, for lr_undo_last_step (tools-develop.ts); `run` drops it on any other call but KEEPS_LAST_WRITE. */
  lastWrite: LastWrite | null;
  /** How this engine's last lr_undo_last_step undid, for lr_redo_last_step; dropped as `lastWrite` is. */
  lastUndo: LastUndo | null;
  /** The photos the last call that named any was about (active-source.ts movedPhoto). */
  lastPhotos: readonly string[];
  /** The selection as last read: its active photo and the photos listed (active-source.ts movedPhoto). */
  lastSelection: { active: string; photos: ReadonlySet<string> } | null;
  /** The tool calls the call deadline keeps now (deadline.ts); server.ts sets it. */
  calls: () => RunningCall[];
};

/** `uuid`: the photo the undo ran on (plain Edit > Undo without one). */
export type LastUndo = { via: "undo"; uuid?: string | undefined } | { via: "snapshot"; uuid: string; name: string };

/** `after`: the write's read-back, so the undo can tell a later edit made in Lightroom (Greptile, PR #253). */
export type LastWrite = { uuid: string; before: SdkSettings; after: SdkSettings; compare: string[]; snapshot?: { id: string; name: string } | undefined };

/**
 * The calls that keep `lastWrite`: reads a client makes between a write and its undo, and the undo itself. Any other
 * call drops it, so the undo never names a photo a later write changed or removed (Greptile, PR #251); a read not
 * listed only makes the next undo the plain one.
 */
const KEEPS_LAST_WRITE = new Set(["lr_remember", "lr_review_memory", "lr_get_memory", "lr_undo_last_step", "lr_redo_last_step", "lr_get_preview", "lr_get_metadata", "lr_get_metrics", "lr_get_selected_photos", "lr_get_active_photo_context", "lr_list_snapshots", "lr_get_photo_stats", "lr_get_contact_sheet", "lr_read_sidecar", "lr_find_duplicates", "lr_suggest_corrections", "lr_audit_catalog", "lr_segment_scenes", "lr_audit_exports", "lr_get_write_status", "lr_summarize_develop_settings", "lr_help"]);

export const ms = (since: number): number => Math.round((performance.now() - since) * 10) / 10;

export function createContext(deps: ToolsDeps): ToolContext {
  const historyPrefix = deps.historyPrefix ?? `AVG ${randomUUID().slice(0, 4)}`;
  if (!historyPrefix.startsWith("AVG ")) throw new Error(`history prefix must start with "AVG ": ${historyPrefix}`);
  const ctx: ToolContext = { deps: { ...deps, ensureBridge: guardedBridge(deps.client, deps.ensureBridge) }, connect: deps.ensureBridge, historyPrefix, now: deps.now ?? (() => new Date()), sessions: null, writes: 0, last: null, hud: null, deck: null, lastWrite: null, lastUndo: null, lastPhotos: [], lastSelection: null, calls: () => [] };
  if (deps.journal) deps.client.observe = observeCommand;
  const settings = deps.settings;
  const withSessions = deps.intents !== undefined && deps.sessionLogDir !== undefined;
  const hud = withSessions && deps.hud !== false ? new HudPublisher(deps.client, { record: (r) => logHud(ctx, "hud_update", r) }) : null;
  ctx.hud = hud;
  const { launcher, waitMs, ...deckOptions } = deps.deck ?? {};
  const deck =
    hud && deps.deck
      ? new Deck({
          client: deps.client,
          engineVersion: deps.engineVersion ?? "unknown",
          openSession: () => ctx.sessions?.current()?.id ?? null,
          busy: () => ctx.sessions?.busy() ?? false,
          record: (r) => logHud(ctx, "hud_channel", r),
          ...deckOptions,
        })
      : null;
  ctx.deck = deck;
  const sink = hud && deck ? new HudFanOut(hud, deck, new HudLauncher(launcher), deps.client, waitMs !== undefined ? { waitMs } : {}) : hud;
  ctx.sessions =
    deps.intents && deps.sessionLogDir
      ? new SessionManager({
          client: deps.client,
          map: deps.map,
          intents: deps.intents,
          render: (r) => renderRequest(ctx, { longEdge: r.longEdge, quality: r.quality, targetUuid: r.targetUuid, regions: r.regions, measureEdge: r.measureEdge }),
          // Phase 10 row 8 (session\references.ts): by photo_uuid, so not the last render (ctx.last) and not the selection (bridge\protocol.ts:78-81).
          renderReference: (r) => deps.previews.render({ longEdge: r.longEdge, quality: r.quality, photoUuid: r.uuid, measureEdge: r.measureEdge }),
          collectionPhotos: (name, limit) => collectionPhotos(deps.client, name, limit),
          logDir: deps.sessionLogDir,
          ...(settings ? { readPage: () => settings.read() } : {}),
          ...(deps.logFolders ? { logFolders: deps.logFolders } : {}),
          ...(sink ? { hud: sink } : {}),
          ...(deps.approvalWaitMs !== undefined ? { approvalWaitMs: deps.approvalWaitMs } : {}),
          engineVersion: deps.engineVersion ?? "unknown",
          now: ctx.now,
        })
      : null;
  if (hud && ctx.sessions) {
    const events = new HudEvents(deps.client, ctx.sessions, hud, { record: (r) => logHud(ctx, "hud_event", r), now: ctx.now, ...(deck ? { deck } : {}) });
    deck?.onEvent((e) => events.handle(e, "channel"));
    if (deck) new DeckMenu(deps.client, deck, { record: (r) => logHud(ctx, "hud_menu", r) });
    deck?.onShow((m) => ctx.sessions?.showCopy(m.session_id, m.variant, (r) => logHud(ctx, "hud_show", r)));
  }
  return ctx;
}

/** A HUD update or event in the tool log: the updates the HUD refused or did not answer, the first it took, every event. */
function logHud(ctx: ToolContext, tool: string, record: { ok: boolean; duration_ms?: number } & Record<string, unknown>): void {
  ctx.deps.log?.append({ ...record, ts: ctx.now().toISOString(), tool, ok: record.ok, duration_ms: record.duration_ms ?? 0 });
}

/**
 * Refuses with PLUGIN_TOO_OLD, before anything is sent, when Lightroom runs a plugin older than
 * `minimum`; `why` says what the tool needs from it.
 */
export function needPlugin(ctx: ToolContext, tool: string, minimum: string, why: string): void {
  const version = ctx.deps.client.hello()?.plugin_version;
  if (pluginVersionAtLeast(version, minimum)) return;
  throw new ToolError(
    "PLUGIN_TOO_OLD",
    `${tool} needs the LrC-AVG plugin ${minimum} or later (${why}); Lightroom runs ${String(version ?? "an unknown version")}. Restart Lightroom so it loads the current plugin.`,
    false,
  );
}

export function sessionTools(ctx: ToolContext): SessionManager {
  if (!ctx.sessions) throw new ToolError("INTERNAL_ERROR", "This engine was started without the intent library or a session log folder.", false);
  return ctx.sessions;
}

/**
 * For the read tools' optional session_id (lr_get_preview, lr_get_metrics): the open session with this id;
 * SESSION_ENDED when the user ended it from the HUD; SESSION_NOT_ACTIVE when another session is open. With
 * no session open, null: the id is ignored and the tool reads the selected photo, since a model that fills
 * every optional field sent a placeholder ("selected") and got no image [handle:
 * docs\reports\phase8.5\clients-probe.json clients[1], OpenCode with openrouter/openai/gpt-6-luna].
 */
export function openSession(ctx: ToolContext, sessionId: string): { id: string; uuid: string } | null {
  const byUser = ctx.sessions?.userEnded(sessionId) ?? null;
  if (byUser) throw endedError(byUser);
  const open = ctx.sessions?.current() ?? null;
  if (!open) return null;
  if (open.id !== sessionId) throw new ToolError("SESSION_NOT_ACTIVE", `Session ${sessionId} is not the open one: call again with session_id "${open.id}".`, true, { session_id: sessionId, open_session_id: open.id });
  return open;
}

/**
 * How long a tool that only needs the page's folders (the intent tools, lr_get_session_log) waits
 * for Lightroom, the connection and the get_prefs answer together, before it keeps the folders it
 * has: the plugin answered a ping in 0.35 ms (median) and a connection took 521 ms [handle:
 * docs\reports\phase1\PHASE1.md "Numbers", connect_ms]; 2 s is [inference].
 */
export const PAGE_WAIT_MS = 2000;
/** get_prefs gets at least this long, even when the connection took nearly all of PAGE_WAIT_MS [inference]. */
const MIN_PAGE_REQUEST_MS = 100;

/**
 * Read the settings page for its folders (decision 2A of the PHASE5_PLAN row 3 plan [stated: Jim,
 * 2026-09-28, "Go with recommendations"]), within PAGE_WAIT_MS (plus at most MIN_PAGE_REQUEST_MS):
 * the connection first, then get_prefs with what is left (Greptile, PR #44). Never throws: without
 * an answer the folders stay as read before (or the variable's, or the defaults). Returns how the
 * read went, for the result; null for an engine without the page (the checks, the tests).
 */
export async function readPageFolders(ctx: ToolContext): Promise<string | null> {
  const settings = ctx.deps.settings;
  if (!settings) return null;
  const kept = (): string => (settings.last() ? "the page's folder as read before" : "no page read yet");
  const deadline = performance.now() + PAGE_WAIT_MS;
  try {
    await ctx.connect(PAGE_WAIT_MS);
    const r = await settings.read(Math.max(MIN_PAGE_REQUEST_MS, Math.round(deadline - performance.now())));
    return r.read ? "read now" : `not read (${r.note ?? "no answer"}); ${kept()}`;
  } catch (err) {
    return `not read (${toToolError(err).code}); ${kept()}`;
  }
}

/** A tool that reads only the page's folders uses the bridge only when there is a page (the gate's idle release, PR #22). */
export function pageBridgeUse(ctx: ToolContext): { usesBridge: boolean } {
  return { usesBridge: ctx.deps.settings !== undefined };
}

export function library(ctx: ToolContext): IntentLibrary {
  if (!ctx.deps.intents) throw new ToolError("INTERNAL_ERROR", "This engine was started without the intent library.", false);
  return ctx.deps.intents;
}

export async function render(ctx: ToolContext, longEdge: number, targetUuid?: string, regions: readonly Region[] = [], quality = PREVIEW_QUALITY): Promise<RenderedPreview> {
  return renderRequest(ctx, {
    longEdge,
    quality,
    regions,
    ...(targetUuid !== undefined ? { targetUuid } : {}),
  });
}

/** Render any preview request (lr_sync_series names its photos with photoUuid) and keep it as the last render. */
export async function renderRequest(ctx: ToolContext, request: PreviewRequest): Promise<RenderedPreview> {
  const preview = await ctx.deps.previews.render(request);
  ctx.last = {
    uuid: preview.uuid,
    preview_hash: preview.sha256,
    rendered_at: preview.rendered_at,
    width: preview.width,
    height: preview.height,
    metrics: preview.metrics,
  };
  return preview;
}

export function describe(preview: RenderedPreview): Record<string, unknown> {
  return {
    uuid: preview.uuid,
    preview_hash: preview.sha256,
    preview_source: preview.source,
    width: preview.width,
    height: preview.height,
    bytes: preview.bytes,
    reencoded: preview.reencoded,
    // A session's measure_long_edge (issue #168): the metrics are of a larger export than this image.
    ...(preview.measured_long_edge > Math.max(preview.width, preview.height) ? { measured_long_edge: preview.measured_long_edge } : {}),
  };
}

/**
 * Run a tool: log it (progress_token from call-context.ts), and tell the bridge gate a call is in
 * progress. A call for something this Lightroom is too old for is refused first, from the version in hello
 * (lightroom-support.ts, issue #394); only such a call connects here. A tool that never uses Lightroom (`usesBridge: false`, the intent tools) leaves the gate
 * alone, so it does not restart the idle release of a bridge lock this engine holds (Greptile, PR #22)
 * [handle: the gate's idle timer is cleared and restarted only in beginUse/endUse, bridge-gate.ts; test
 * tests\intents.test.ts "leaves the bridge gate alone": three intent calls, 0 gate calls].
 */
export function run(ctx: ToolContext, tool: string, args: unknown, fn: () => Promise<ToolOutput>): Promise<ToolOutput>;
export function run(ctx: ToolContext, tool: string, args: unknown, options: { usesBridge: boolean }, fn: () => Promise<ToolOutput>): Promise<ToolOutput>;
export async function run(
  ctx: ToolContext,
  tool: string,
  args: unknown,
  optionsOrFn: { usesBridge: boolean } | (() => Promise<ToolOutput>),
  maybeFn?: () => Promise<ToolOutput>,
): Promise<ToolOutput> {
  const fn = typeof optionsOrFn === "function" ? optionsOrFn : (maybeFn as () => Promise<ToolOutput>);
  const usesBridge = typeof optionsOrFn === "function" ? true : optionsOrFn.usesBridge;
  const [ts, started] = [ctx.now().toISOString(), performance.now()];
  if (!KEEPS_LAST_WRITE.has(tool)) ctx.lastWrite = ctx.lastUndo = null;
  if (usesBridge) ctx.deps.onCallStart?.();
  try {
    const needed = featuresNeeded(tool, args);
    if (needed.length > 0) {
      await ctx.deps.ensureBridge();
      refuseUnsupported(tool, needed, ctx.deps.client.hello());
    }
    const out = await recordWrites(ctx.deps.journal, tool, args, ctx.now, fn, () => ctx.deps.client.hello()?.catalog_path);
    ctx.deps.log?.append({ ts, tool, ok: true, duration_ms: ms(started), args, ...callLogFields(), ...out.log });
    const photos = [...photosOf(args), ...photosOf(out.json), ...photosOf({ items: out.json["photos"] }), ...(ctx.sessions?.current()?.photos.map((p) => p.uuid) ?? [])];
    if (ctx.sessions?.current()) ctx.lastSelection = null;
    if (photos.length > 0) ctx.lastPhotos = [...new Set(photos)];
    return out;
  } catch (err) {
    const error = toToolError(err, ctx.deps.client.hello());
    ctx.deps.log?.append({ ts, tool, ok: false, duration_ms: ms(started), args, ...callLogFields(), error: error.body() });
    throw error;
  } finally {
    if (usesBridge) ctx.deps.onCallEnd?.();
  }
}
