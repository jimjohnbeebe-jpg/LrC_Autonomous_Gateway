// Bridge client: the engine side of the dual-socket bridge (ARCHITECTURE sections 1-3, AVG-004).
//
// Lightroom listens and the engine connects, on 127.0.0.1 only (PRD NFR-4):
//   command socket -> plugin receive port (8765): the engine writes commands
//   event socket   <- plugin send port (8766): the engine reads responses and events
// Lifecycle (PRD FR-1.3): try both ports every 2 s until the plugin is there; send `hello`; ping
// every 2 s; after 3 heartbeats without any inbound line, drop both sockets and reconnect.
// Pending requests are rejected when the bridge drops, never left hanging. While the engine allows a
// longer silence (`silenceAllowanceMs`, a session is open: PHASE5_PLAN row 5, decision D1), the drop
// waits that long, and a request the silent plugin has not answered waits with it instead of timing
// out: the plugin went silent for 11-34 s while Plug-in Manager or a menu was open [handle: vault
// PHASE5_PLAN.md rows 3 and 4, the probes of 2026-09-29 and 2026-09-30]; that Lightroom pauses its
// tasks then, and answers the queued commands after, is [inference]. A waiting request allows its own timeout (#325).
//
// Derived from Automaat's server/src/plugin-socket.ts and server/src/dispatcher.ts (MIT, see
// engine/THIRD_PARTY_NOTICES.md): the connect-then-reconnect TCP client and the id-correlated
// request table with timeouts. Automaat connects the request side first [upstream claim:
// vendor/automaat/server/src/index.ts:143-157]; we also wait `connectGapMs` before the event socket,
// so the plugin can rebind its send socket for the new client first (Phase 0, P-13).
//
// Every command carries the token the plugin writes at start (see protocol.ts). The client reads it
// before each connection attempt, and a command refused as "unauthorized" (the plugin restarted and
// made a new token) drops the connection so the next attempt reads the file again. It reads the
// plugin's ports file then too (endpoint.ts, PHASE5_PLAN row 3), unless both ports are given.

import { randomUUID } from "node:crypto";
import type net from "node:net";
import { choosePorts, defaultTokenPath, openSocket, portsFileReader, readTokenFile, type BridgePorts } from "./endpoint.js";
import { LineSplitter, LineTooLongError } from "./lines.js";
import {
  COMMANDS,
  inboundSchema,
  PROTOCOL_VERSION,
  type CommandName,
  type CommandPayloads,
  type CommandResult,
  type EventEnvelope,
  type LoadWatch,
} from "./protocol.js";
import type { HelloResult } from "./protocol-results.js";
import { BridgeError, type BridgeClientOptions, type BridgeState, type BridgeStats, type CommandObserver } from "./types.js";

export { BridgeError, type BridgeClientOptions, type BridgeState, type BridgeStats };

type Pending = {
  name: string;
  resolve: (payload: unknown) => void;
  reject: (error: BridgeError) => void;
  timer: NodeJS.Timeout;
  since: number;
  /** The silence this request allows while it waits: its timeout; 0 for hello and ping. */
  allowMs: number;
};

const DEFAULTS = {
  host: "127.0.0.1",
  reconnectMs: 2000,
  heartbeatMs: 2000,
  missedBeats: 3,
  requestTimeoutMs: 15000,
  handshakeTimeoutMs: 5000,
  connectTimeoutMs: 2000,
  connectGapMs: 500,
  engineVersion: "0.0.0",
};

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class BridgeClient {
  private readonly opts: Required<Omit<BridgeClientOptions, "log" | "readToken" | "readPorts" | "commandPort" | "eventPort" | "silenceAllowanceMs" | "loadWatch">>;
  private readonly log: (message: string) => void;
  private readonly silenceAllowance: () => number;
  private readonly loadWatch: LoadWatch | undefined;
  private readonly readToken: () => string | null;
  private readonly readPorts: (token: string) => BridgePorts | null;
  private readonly givenPorts: { command: number | undefined; event: number | undefined };
  observe: CommandObserver | null = null;
  private token: string | null = null;
  private state: BridgeState = "stopped";
  private attempt = 0;
  private commandSocket: net.Socket | null = null;
  private eventSocket: net.Socket | null = null;
  private splitter = new LineSplitter();
  private readonly pending = new Map<string, Pending>();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private lastInbound = 0;
  private helloResult: HelloResult | null = null;
  private readonly stateListeners = new Set<(state: BridgeState) => void>();
  private readonly eventListeners = new Set<(event: EventEnvelope) => void>();
  readonly stats: BridgeStats = {
    connects: 0,
    connect_failures: 0,
    last_connect_error: null,
    drops: 0,
    last_drop_reason: null,
    malformed_lines: 0,
    unknown_response_ids: 0,
    ports: null,
  };

  constructor(options: BridgeClientOptions = {}) {
    const { log, readToken, readPorts, commandPort, eventPort, silenceAllowanceMs, loadWatch, ...rest } = options;
    this.loadWatch = loadWatch;
    this.opts = { ...DEFAULTS, ...rest };
    this.log = log ?? (() => {});
    this.silenceAllowance = silenceAllowanceMs ?? (() => 0);
    this.readToken = readToken ?? (() => readTokenFile());
    this.readPorts = readPorts ?? portsFileReader(this.log);
    this.givenPorts = { command: commandPort, event: eventPort };
  }

  getState(): BridgeState {
    return this.state;
  }

  /** The plugin's hello payload from the current connection, or null. */
  hello(): HelloResult | null {
    return this.helloResult;
  }

  onStateChange(listener: (state: BridgeState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onEvent(listener: (event: EventEnvelope) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  start(): void {
    if (this.state !== "stopped") return;
    this.setState("connecting");
    void this.connect();
  }

  stop(): void {
    this.attempt++;
    this.clearTimers();
    this.closeSockets();
    this.rejectAll(new BridgeError("stopped", "bridge client stopped", false));
    this.helloResult = null;
    this.setState("stopped");
  }

  /** Resolves with the plugin's hello once connected; rejects after timeoutMs. */
  waitConnected(timeoutMs: number): Promise<HelloResult> {
    if (this.state === "connected" && this.helloResult) return Promise.resolve(this.helloResult);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new BridgeError("not_connected", `Lightroom plugin not connected within ${timeoutMs} ms`, true));
      }, timeoutMs);
      const off = this.onStateChange((state) => {
        if (state === "connected" && this.helloResult) {
          clearTimeout(timer);
          off();
          resolve(this.helloResult);
        }
      });
    });
  }

  /** Send a command and wait for its validated result. Rejects with BridgeError. */
  request<N extends CommandName>(name: N, payload: CommandPayloads[N], options: { timeoutMs?: number } = {}): Promise<CommandResult<N>> {
    if (this.state !== "connected") {
      return Promise.reject(new BridgeError("not_connected", `bridge is ${this.state}`, true, name));
    }
    return this.send(name, payload, options.timeoutMs ?? this.opts.requestTimeoutMs, true);
  }

  /** `waitOutPause`: past its timeout, the request waits while the plugin is paused (silenceAllowanceMs). Not for hello and ping. */
  private async send<N extends CommandName>(name: N, payload: CommandPayloads[N], timeoutMs: number, waitOutPause = false): Promise<CommandResult<N>> {
    const socket = this.commandSocket;
    if (!socket) throw new BridgeError("not_connected", "no command socket", true, name);
    const id = randomUUID();
    const settled = waitOutPause ? this.observe?.(id, name, payload) : undefined;
    const line = JSON.stringify({ id, type: "cmd", name, ts: new Date().toISOString(), token: this.token, ...(settled ? { keep: true } : {}), payload }) + "\n";
    const answer = new Promise<unknown>((resolve, reject) => {
      let waited = false;
      const expire = (): void => {
        if (waitOutPause && this.pluginPaused()) {
          waited = true;
          waiter.timer = setTimeout(expire, this.opts.heartbeatMs);
          return;
        }
        if (waited) {
          // The pause is over (a pong came) but the plugin may still be working on this request: give it
          // its whole timeout again from here, not one more beat (issue #127 review).
          waited = false;
          waiter.timer = setTimeout(expire, timeoutMs);
          return;
        }
        this.pending.delete(id);
        reject(new BridgeError("timeout", `${name}: no response within ${timeoutMs} ms`, true, name));
      };
      const waiter: Pending = { name, resolve, reject, since: Date.now(), timer: setTimeout(expire, timeoutMs), allowMs: waitOutPause ? timeoutMs : 0 };
      this.pending.set(id, waiter);
      socket.write(line, (err) => {
        if (!err) return;
        clearTimeout(waiter.timer);
        this.pending.delete(id);
        reject(new BridgeError("disconnected", `${name}: write failed: ${err.message}`, true, name));
      });
    });
    if (settled) answer.then((r) => settled(r), (err: BridgeError) => settled(undefined, err));
    const raw = await answer;
    const parsed = COMMANDS[name].safeParse(raw);
    if (!parsed.success) {
      throw new BridgeError("bad_response", `${name}: unexpected result: ${parsed.error.message}`, false, name);
    }
    return parsed.data as CommandResult<N>;
  }

  private setState(state: BridgeState): void {
    if (this.state === state) return;
    this.state = state;
    this.log(`bridge: ${state}`);
    for (const listener of this.stateListeners) listener(state);
  }

  private async connect(): Promise<void> {
    const attempt = ++this.attempt;
    const current = (): boolean => attempt === this.attempt;
    this.setState("connecting");
    try {
      const token = (this.token = this.readToken());
      if (token === null) {
        throw new Error(`no bridge token at ${defaultTokenPath()} (is Lightroom running with the LrC-AVG plugin enabled?)`);
      }
      const ports = (this.stats.ports = choosePorts(this.givenPorts, () => this.readPorts(token)));
      const commandSocket = await openSocket(this.opts.host, ports.command, this.opts.connectTimeoutMs);
      if (!current()) return void commandSocket.destroy();
      this.commandSocket = commandSocket;
      commandSocket.on("error", (err) => current() && this.drop(`command socket error: ${err.message}`));
      commandSocket.on("close", () => current() && this.drop("command socket closed"));

      await delay(this.opts.connectGapMs);
      if (!current()) return;
      const eventSocket = await openSocket(this.opts.host, ports.event, this.opts.connectTimeoutMs);
      if (!current()) return void eventSocket.destroy();
      this.eventSocket = eventSocket;
      this.splitter = new LineSplitter();
      eventSocket.setEncoding("utf8");
      eventSocket.on("data", (chunk: string) => current() && this.onData(chunk));
      eventSocket.on("error", (err) => current() && this.drop(`event socket error: ${err.message}`));
      eventSocket.on("close", () => current() && this.drop("event socket closed"));

      this.setState("handshaking");
      this.lastInbound = Date.now();
      const hello = await this.send("hello", { protocol: PROTOCOL_VERSION, engine_version: this.opts.engineVersion, ...(this.loadWatch ? { load_watch: this.loadWatch } : {}) }, this.opts.handshakeTimeoutMs);
      if (!current()) return;
      if (hello.protocol !== PROTOCOL_VERSION) {
        this.drop(`plugin speaks protocol ${hello.protocol}, engine speaks ${PROTOCOL_VERSION}`);
        return;
      }
      this.helloResult = hello;
      this.stats.connects++;
      this.startHeartbeat(attempt);
      this.setState("connected");
    } catch (err) {
      if (current()) this.drop(err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * While the engine allows a longer silence than three beats, the plugin is taken as paused (its
   * bridge task not running), not gone, once it has missed a beat: no line for 1.5 heartbeats, where
   * a running plugin answers a ping every beat [inference: pings go every heartbeatMs, a pong took
   * 0.35 ms (median) in Phase 1, docs\reports\phase1\PHASE1.md "Numbers"]. So a request with a
   * timeout shorter than three beats (a HUD update's 5 s) waits on too (Greptile, PR #47) [handle:
   * tests\bridge-pause.test.ts "waits out a pause with a request whose timeout is shorter than three beats"]. Public for the Deck's "waiting" (hud\extras.ts lightroomState, Phase 7 E10).
   */
  pluginPaused(): boolean {
    const { heartbeatMs, missedBeats } = this.opts;
    return this.allowedSilence() > heartbeatMs * missedBeats && Date.now() - this.lastInbound > heartbeatMs * 1.5;
  }

  /** The commands sent and not answered yet, oldest first, without the bridge's own hello and ping (issue #402). */
  running(): Array<{ command: string; ms: number }> {
    return [...this.pending.values()].filter((w) => w.name !== "hello" && w.name !== "ping").map((w) => ({ command: w.name, ms: Date.now() - w.since }));
  }

  private readonly allowedSilence = (): number => Math.max(this.silenceAllowance(), ...[...this.pending.values()].map((w) => w.allowMs));

  private startHeartbeat(attempt: number): void {
    const { heartbeatMs, missedBeats } = this.opts;
    this.heartbeatTimer = setInterval(() => {
      if (attempt !== this.attempt) return;
      const silentMs = Date.now() - this.lastInbound;
      if (silentMs > Math.max(heartbeatMs * missedBeats, this.allowedSilence())) {
        this.drop(`heartbeat: no message from the plugin for ${silentMs} ms`);
        return;
      }
      this.send("ping", {}, heartbeatMs * missedBeats).catch(() => {
        // A lost ping shows up as silence; the check above handles it.
      });
    }, heartbeatMs);
  }

  private onData(chunk: string): void {
    let lines: string[];
    try {
      lines = this.splitter.push(chunk);
    } catch (err) {
      if (err instanceof LineTooLongError) return this.drop(err.message);
      throw err;
    }
    for (const line of lines) {
      this.lastInbound = Date.now();
      let json: unknown;
      try {
        json = JSON.parse(line);
      } catch {
        this.stats.malformed_lines++;
        this.log(`bridge: ignored a line that is not JSON (${line.length} chars)`);
        continue;
      }
      const parsed = inboundSchema.safeParse(json);
      if (!parsed.success) {
        this.stats.malformed_lines++;
        this.log(`bridge: ignored a line that is not a response or event: ${parsed.error.message}`);
        continue;
      }
      const message = parsed.data;
      if (message.type === "evt") {
        for (const listener of this.eventListeners) listener(message);
        continue;
      }
      const waiter = this.pending.get(message.id);
      if (!waiter) {
        this.stats.unknown_response_ids++;
        this.log(`bridge: response ${message.name} ${message.id} has no waiting request (timed out?)`);
        continue;
      }
      this.pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.ok) {
        waiter.resolve(message.payload);
      } else {
        const e = message.error;
        waiter.reject(
          new BridgeError(e?.code ?? "plugin_error", e?.message ?? "the plugin reported a failure", e?.recoverable ?? false, waiter.name),
        );
        if (e?.code === "unauthorized") {
          // The plugin has another token (it restarted): reconnect, reading the token file again.
          this.drop("the plugin refused the bridge token");
          return;
        }
      }
    }
  }

  private drop(reason: string): void {
    if (this.state === "stopped") return;
    this.attempt++;
    if (this.state === "connecting") {
      // Lightroom not running or the plugin not listening yet: retry quietly.
      this.stats.connect_failures++;
      this.stats.last_connect_error = reason;
    } else {
      this.stats.drops++;
      this.stats.last_drop_reason = reason;
      this.log(`bridge: dropped (${reason})`);
    }
    this.clearTimers();
    this.closeSockets();
    this.rejectAll(new BridgeError("disconnected", `bridge dropped: ${reason}`, true));
    this.helloResult = null;
    this.setState("connecting");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, this.opts.reconnectMs);
  }

  private closeSockets(): void {
    this.commandSocket?.destroy();
    this.eventSocket?.destroy();
    this.commandSocket = null;
    this.eventSocket = null;
    this.splitter.reset();
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
  }

  private rejectAll(error: BridgeError): void {
    for (const [id, waiter] of this.pending) {
      clearTimeout(waiter.timer);
      waiter.reject(new BridgeError(error.code, error.message, error.recoverable, waiter.name));
      this.pending.delete(id);
    }
  }
}
