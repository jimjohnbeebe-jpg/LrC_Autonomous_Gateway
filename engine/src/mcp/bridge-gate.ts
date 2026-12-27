// The engine talks to Lightroom only while it holds the instance lock (instance-lock.ts). Without
// the lock, tools answer ENGINE_BUSY, and the engine leaves the shared previews folder alone
// (`onAcquire` runs only once the lock is held).
//
// The lock is taken on the first tool call that needs the bridge, not when the engine starts, and
// (with `idleReleaseMs`) given back after that long without a tool call. Claude Desktop started two
// lrc-avg engines in the same second and sent every tool call to the one that did not hold the
// lock, because the other took it at start-up and was never called [handle: Jim's Phase 2 run,
// 2026-09-26: PIDs 2304 and 12632, both main.js children of claude.exe 10416 created 16:55:50 local;
// %LOCALAPPDATA%\Claude\Logs\mcp-server-lrc-avg.log, tool calls id 2-4 answered ENGINE_BUSY naming
// 2304; logs\engine-20260926.jsonl]. Why Desktop keeps two engines is [unverified].

import { BridgeError, type BridgeClient } from "../bridge/index.js";
import { ToolError } from "./errors.js";
import type { InstanceLock, LockResult } from "./instance-lock.js";

/**
 * How long a tool call waits for a plugin that is silent or lost its link. Connecting took 521 ms in
 * Phase 1 run 3 [handle: docs\reports\phase1\PHASE1.md "Numbers", connect_ms]. It does not cover a
 * Lightroom start: "starting generation" to "listening" took 18.5 s (p50) and at most 102 s, over 15 s
 * in 37 of 53 starts [handle: %TEMP%\LrC-AVG\bridge.log, 2026-12-06 to 2026-12-27; issue #394]. So a
 * port that refuses is answered sooner (REFUSED_MS).
 */
const DEFAULT_WAIT_MS = 15000;

/**
 * Lightroom is closed or still starting: the plugin's port refuses, or there is no token file. The
 * first try to fail so this long after the call began ends the wait; the client tries every 2 s, so
 * that is 3-5 s into the call, after at least two tries (issue #394 [stated: Jim, 2026-12-27, "Go with it"]).
 */
const REFUSED_MS = 3000;
const REFUSED_POLL_MS = 50;

/**
 * While a session is open, how long the plugin may be silent before the bridge drops (the bridge
 * client's silenceAllowanceMs; PHASE5_PLAN row 5, decision D1 [stated: Jim, 2026-09-30, "Go with
 * recommendations"]). The plugin went silent for 11.5 s and 14.5 s while Plug-in Manager was open,
 * and for 34 s during a menu use [handle: vault PHASE5_PLAN.md row 3 "Probe done" and row 4 "Probe
 * 2"; a pause of its tasks is [inference]]; 60 s is the window ARCHITECTURE section 2 gives a session
 * to resume after the bridge is lost. Outside a session the heartbeat's 6 s stays.
 */
export const SESSION_SILENCE_MS = 60000;

export class BridgeGate {
  private readonly client: BridgeClient;
  private readonly acquire: () => Promise<LockResult>;
  private readonly waitMs: number;
  private readonly refusedMs: number;
  /** When the plugin was last there: a link up, or a try that got further than its port. */
  private linkedAt = -Infinity;
  private readonly onAcquire: () => void;
  private readonly idleReleaseMs: number | null;
  private readonly onIdleRelease: () => void;
  private readonly keepWhile: () => boolean;
  private lock: InstanceLock | null = null;
  private starting: Promise<boolean> | null = null;
  private lastBusy: { port: number; pid: number | null } | null = null;
  private active = 0;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    client: BridgeClient,
    acquire: () => Promise<LockResult>,
    options: { waitMs?: number; refusedMs?: number; onAcquire?: () => void; idleReleaseMs?: number; onIdleRelease?: () => void; keepWhile?: () => boolean } = {},
  ) {
    this.client = client;
    this.acquire = acquire;
    this.waitMs = options.waitMs ?? DEFAULT_WAIT_MS;
    this.refusedMs = options.refusedMs ?? REFUSED_MS;
    let up = false;
    client.onStateChange((state) => {
      if (up) this.linkedAt = performance.now();
      up = state === "handshaking" || state === "connected";
    });
    this.onAcquire = options.onAcquire ?? (() => {});
    this.idleReleaseMs = options.idleReleaseMs ?? null;
    this.onIdleRelease = options.onIdleRelease ?? (() => {});
    this.keepWhile = options.keepWhile ?? (() => false);
  }

  /** A tool call begins: no idle release while any call runs. */
  beginUse(): void {
    this.active++;
    this.clearIdle();
  }

  /**
   * A tool call ended: when none is left, give the lock back after `idleReleaseMs` without a new one.
   * While `keepWhile` holds (a session is open), the idle time starts again instead: the HUD's buttons
   * reach the engine only over the bridge (PHASE5_PLAN decision 5) [handle: tests\mcp-lock.test.ts
   * "keeps the bridge while a session is open, and gives it back an idle time after it ends"].
   */
  endUse(): void {
    this.active = Math.max(0, this.active - 1);
    if (this.active > 0 || this.idleReleaseMs === null || !this.lock) return;
    this.armIdle(this.idleReleaseMs);
  }

  private armIdle(idleMs: number): void {
    this.clearIdle();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.active > 0 || !this.lock) return;
      if (this.keepWhile()) return this.armIdle(idleMs);
      this.onIdleRelease();
      void this.release();
    }, idleMs);
    this.idleTimer.unref();
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Take the lock if it is free and start connecting. Resolves with whether this engine holds it. */
  start(): Promise<boolean> {
    if (this.lock) return Promise.resolve(true);
    // One attempt at a time: two tool calls at once must not both try to listen on the lock port.
    this.starting ??= this.acquire()
      .then((result) => {
        if (!result.ok) {
          this.lastBusy = { port: result.port, pid: result.pid };
          this.linkedAt = performance.now();
          return false;
        }
        this.lock = result.lock;
        this.lastBusy = null;
        this.onAcquire();
        this.client.start();
        return true;
      })
      .finally(() => {
        this.starting = null;
      });
    return this.starting;
  }

  holdsLock(): boolean {
    return this.lock !== null;
  }

  /**
   * Resolves when the bridge is connected; throws ENGINE_BUSY or the bridge's own error. `waitMs`
   * replaces the usual wait (the intent tools wait less, mcp\tools-shared.ts PAGE_WAIT_MS; the checks wait
   * minutes for a Lightroom that is starting) and is never cut short.
   */
  async ready(waitMs?: number): Promise<void> {
    if (!(await this.start())) {
      const busy = this.lastBusy;
      // A Claude Desktop chat and a Cowork task run separate engines; the second got this answer
      // within 60 s of the first's call [handle: docs\reports\phase11\SHARED-CONNECTION-DESIGN.md
      // section 6 "Observed"]. The holder lets go after main.ts IDLE_RELEASE_MS without a call,
      // or never while its edit is open (keepWhile), so the text names both ways out (issue #211, option B).
      throw new ToolError(
        "ENGINE_BUSY",
        `Another LrC-AVG engine (process ${busy?.pid ?? "unknown"}) is using the Lightroom bridge: ` +
          "another Claude chat, Cowork or Code task, another AI app using LrC-AVG, or a dev check. " +
          "Use LrC-AVG from one of them at a time. To go on here, wait a minute after the other one's " +
          "last LrC-AVG call (end its edit first if it has one open), or quit the other AI app, then try again.",
        true,
        busy ?? undefined,
      );
    }
    if (this.client.getState() === "connected") return;
    // Say why: e.g. no token file (plugin not running) or the connection refused.
    const connected = this.client.waitConnected(waitMs ?? this.waitMs).catch((err: unknown) => {
      const why = this.client.stats.last_drop_reason ?? this.client.stats.last_connect_error;
      if (err instanceof BridgeError && why) throw new BridgeError(err.code, `${err.message}; last error: ${why}`, err.recoverable);
      throw err;
    });
    if (waitMs !== undefined) return void (await connected);
    const refusal = this.watchRefusal();
    await Promise.race([connected, refusal.refused]).finally(refusal.stop);
  }

  /**
   * `refused` rejects when Lightroom is closed or still starting (REFUSED_MS). Only a try that failed
   * during this call counts, and it is judged right after it failed, so none is under way then: an older
   * last_connect_error says nothing. A link up within the waitMs before the call, ours or that of the engine
   * that answered ENGINE_BUSY, keeps the whole wait, idle release included: the plugin then closes its port and binds it again, about 10 s of socket work in Phase 9
   * [handle: docs\reports\phase9\stall-174.md "tend 10498 ms"; that the port refuses meanwhile is [inference]].
   */
  private watchRefusal(): { refused: Promise<never>; stop: () => void } {
    const { stats } = this.client;
    const began = performance.now();
    let seen = stats.connect_failures;
    let timer: NodeJS.Timeout | undefined;
    const refused = new Promise<never>((_, reject) => {
      timer = setInterval(() => {
        if (stats.connect_failures === seen) return;
        seen = stats.connect_failures;
        const now = performance.now();
        const why = stats.last_connect_error ?? "";
        if (!why.startsWith("no bridge token") && !why.endsWith(`:${stats.ports?.command}: ECONNREFUSED`)) {
          this.linkedAt = now; // e.g. only the event port refused: the plugin is there
        } else if (now - began >= this.refusedMs && began - this.linkedAt >= this.waitMs) {
          reject(new BridgeError("not_connected", `Lightroom is closed or still starting; starting can take a minute or more, so try again then; last error: ${why}`, true));
        }
      }, REFUSED_POLL_MS);
    });
    return { refused, stop: () => clearInterval(timer) };
  }

  /** Stop the bridge and give the lock back; resolves once the lock port is free. */
  async release(): Promise<void> {
    this.clearIdle();
    this.client.stop();
    const lock = this.lock;
    this.lock = null;
    await lock?.release();
  }
}
