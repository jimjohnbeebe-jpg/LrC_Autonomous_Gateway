#!/usr/bin/env node
// The engine's entry point: a stdio MCP server that Claude Desktop starts and owns (ARCHITECTURE
// section 2, AVG-002). stdout carries the MCP stream, so everything else goes to stderr (Claude
// Desktop keeps it in its mcp-server-<name>.log) and to the tool log (log/tool-log.ts).
//
// Start-up: serve MCP. The instance lock and the connection to Lightroom are taken on the first
// tool call that needs them, and given back after IDLE_RELEASE_MS without a call (bridge-gate.ts):
// Claude Desktop kept a second engine that it never called, and that one must not hold the bridge
// [handle: Jim's Phase 2 run, 2026-09-26, PIDs 2304 and 12632; the details are in bridge-gate.ts;
// why Desktop keeps two engines is unverified]. A call waits up to 15 s for the connection, about 4 s when Lightroom is closed
// (bridge-gate.ts). Old previews, and logs past their time (log\tidy-logs.ts), are purged when this engine takes
// the lock (PRD NFR-6), and again at shutdown if it holds it: an engine without the lock never
// touches the shared previews folder, where the engine that holds it may have a preview waiting.
// The plugin's exports folder (lr_export_photos) is purged at the same two points, but for a folder a
// failed placement kept during this run (library\files.ts purgeExports, issue #76).
// Settings (PHASE5_PLAN row 3): the bridge client finds the plugin's ports in its ports file unless
// LRC_AVG_*_PORT sets them (bridge\endpoint.ts); the settings page is read at each session start
// and by the intent tools, lr_get_session_log and lr_sync_series, and moves the intents and session
// log folders (settings\folders.ts). The tool log stays in the folder it opened in here
// (PHASE5_PLAN decision 2d).
// The HUD (PHASE5_PLAN row 5): while a session is open the engine keeps the bridge (decision 5: no
// idle release, so the HUD's buttons reach it) and rides out a plugin pause of up to
// SESSION_SILENCE_MS (decision D1, bridge-gate.ts).
// The Deck (Phase 7 row 3, hud\deck.ts): the engine that holds the bridge lock also holds the HUD
// channel. It opens when the lock is taken and closes (deleting hud_endpoint.json) when the lock is given
// back or the engine exits, so only one engine ever writes the endpoint file (spec docs\hud\
// lrc-avg-hud-spec-v2.md 3.2, D3).
// Shutdown: when stdin ends. On Windows the parent often dies without a signal, and an orphaned
// engine would keep the plugin's single-client sockets and the lock [upstream claim:
// vendor\automaat\server\src\index.ts:194-206].

import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { RetryingBridgeClient, readStatusLrcVersion } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { purgeExports } from "../library/files.js";
import { ToolLog, WriteJournal, buildOnDisk, defaultLogDir, engineChanged, tidyLogs } from "../log/index.js";
import { MemoryStore } from "../memory/index.js";
import { writeLastStart } from "../log/last-start.js";
import { loadDefaultParamMap } from "../params/index.js";
import { defaultPresetDir } from "../presets/index.js";
import { PreviewService } from "../preview/index.js";
import { KnownLogFolders, PageSettings, searchOrder } from "../settings/index.js";
import { BridgeGate, SESSION_SILENCE_MS } from "./bridge-gate.js";
import { clientIdentity } from "./client-info.js";
import { devOverrides } from "./dev-overrides.js";
import { acquireInstanceLock } from "./instance-lock.js";
import { PROFILE_ENV, readOnlyMode, toolProfile } from "./profiles.js";
import { createServer } from "./server.js";
import { Tools } from "./tools.js";
import { ENGINE_VERSION } from "./version.js";
import { retryableRead } from "./write-record.js";

const say = (message: string): void => console.error(`[lrc-avg] ${message}`);
// First, before the lock and the bridge: a value it does not take ends the start (issue #285).
const readOnly = ((): boolean => {
  try {
    return readOnlyMode();
  } catch (err) {
    say((err as Error).message);
    return process.exit(1);
  }
})();
/**
 * Give the bridge back after a minute without a tool call, so another engine (a second Claude
 * Desktop consumer) can take it. Taking it again costs a reconnect: 521 ms in Phase 1 run 3
 * [handle: docs\reports\phase1\PHASE1.md "Numbers", connect_ms]. The minute is [inference].
 */
const IDLE_RELEASE_MS = 60000;

/** This file as Node resolved it, and the build it was when this engine started (issue #402). */
const MAIN_JS = fileURLToPath(import.meta.url);
const startedBuild = buildOnDisk(MAIN_JS);

const dev = devOverrides();
/** Whether a session is open; set once the tools exist (the client and the gate are made first). */
let sessionOpen = (): boolean => false;
/** Until when a tool outside a session (lr_apply_denoise) asked for the session's allowance (issue #226). */
let quietUntil = 0;
const client = new RetryingBridgeClient(retryableRead, {
  engineVersion: ENGINE_VERSION,
  log: say,
  silenceAllowanceMs: () => (sessionOpen() || Date.now() < quietUntil ? SESSION_SILENCE_MS : 0),
  ...dev.bridge,
});
const previews = new PreviewService(client);
const toolLog = new ToolLog(defaultLogDir());
const journal = new WriteJournal();
const settings = new PageSettings(client);
// Issue #482, step M0: a line in the memory digest for each ended session that has none yet (memory\store.ts). Records only;
// read-only mode writes no file. Every folder session logs were written to is looked at, the current one first, so a
// session that ended before the settings page named another folder is not left out (Greptile, PR #483).
const memory = new MemoryStore();
const logFolders = new KnownLogFolders();
const sweepMemory = (): void => {
  if (!readOnly) for (const dir of searchOrder(settings.folders.logDir(), logFolders.list())) memory.sweep(dir);
};
const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort), {
  onAcquire: () => {
    say("took the Lightroom bridge lock");
    previews.purge();
    purgeExports();
    tidyLogs();
    journal.tidy();
    sweepMemory();
    tools
      .deck()
      ?.open()
      .catch((err: unknown) => say(`the HUD channel did not open: ${err instanceof Error ? err.message : String(err)}`));
  },
  idleReleaseMs: IDLE_RELEASE_MS,
  onIdleRelease: () => {
    say(`no tool call for ${IDLE_RELEASE_MS / 1000} s; gave the Lightroom bridge back`);
    tools.deck()?.close();
    sweepMemory(); // no session is open here (keepWhile), so the ones this engine ended are taken in
  },
  keepWhile: () => sessionOpen(),
});

const map = loadDefaultParamMap();
const tools = new Tools({
  client,
  map,
  previews,
  // Read-only mode copies no older intents into the folder: that writes files.
  intents: new IntentLibrary({ map, userDir: () => (readOnly ? settings.folders.intentsDir() : settings.folders.intentsDirMigrating()) }),
  sessionLogDir: () => settings.folders.logDir(),
  settings,
  logFolders,
  memory,
  sweepMemory,
  presetDir: defaultPresetDir() ?? undefined,
  engineVersion: ENGINE_VERSION,
  ensureBridge: (waitMs) => gate.ready(waitMs),
  lastLightroom: () => readStatusLrcVersion(),
  log: toolLog,
  journal,
  engineChange: () => engineChanged(startedBuild, buildOnDisk(MAIN_JS)),
  onCallStart: () => gate.beginUse(),
  onCallEnd: () => gate.endUse(),
  allowQuiet: () => {
    quietUntil = Date.now() + SESSION_SILENCE_MS;
  },
  deck: { log: say },
});
sessionOpen = () => (tools.sessionManager()?.current() ?? null) !== null;
const server = createServer(tools);
// The record that a client really started this engine, and which one, for the Status dialog and the
// setup check (log/last-start.ts, PHASE9_PLAN decision D4). Written once the handshake is done, so
// clientInfo is known: the SDK calls oninitialized on the client's initialized notification and keeps
// clientInfo from the initialize request [handle: node_modules\@modelcontextprotocol\server\dist\
// mcp-oHn3ureC.mjs:854, 871, 1169, SDK 2.4.0]. A failed write is logged and ignored.
server.oninitialized = () => writeLastStart({ engineVersion: ENGINE_VERSION, client: clientIdentity(server.getClientVersion()), log: say });
await server.connect(new StdioServerTransport());

let stopping = false;
const shutdown = (reason: string) => (): void => {
  if (stopping) return;
  stopping = true;
  say(`shutting down: ${reason}`);
  if (gate.holdsLock()) {
    previews.purge();
    purgeExports();
  }
  tools.deck()?.close();
  void gate.release();
  process.exit(0); // the OS frees the lock port with the process
};
process.stdin.once("end", shutdown("stdin ended (the client exited)"));
process.stdin.once("close", shutdown("stdin closed (the client exited)"));
process.once("SIGINT", shutdown("SIGINT"));
process.once("SIGTERM", shutdown("SIGTERM"));

const profile = toolProfile();
if (profile.ignored !== undefined) say(`${PROFILE_ENV}="${profile.ignored}" is not a tool profile or group; serving "${profile.name}"`);
say(`engine ${ENGINE_VERSION} ready on stdio (node ${process.version}); tool profile: ${profile.name}${readOnly ? "; read-only mode" : ""}; tool log: ${toolLog.file()}; previews: ${previews.directory()}`);
