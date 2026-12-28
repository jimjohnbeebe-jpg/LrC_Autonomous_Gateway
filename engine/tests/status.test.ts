// GitHub issue #402: what a `pending` answer and lr_get_write_status say of what Lightroom is doing (src/mcp/activity.ts), and
// whether the engine on disk is another one (src/log/build-on-disk.ts). Real timers: the fake plugin's heartbeat runs on them.

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BridgeClient } from "../src/bridge/index.js";
import type { Step } from "../src/devtools/library-check.js";
import { DEADLINE_MS, statusSteps } from "../src/devtools/status-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { buildOnDisk, engineChanged, WriteJournal, type EngineChange } from "../src/log/index.js";
import { activityText } from "../src/mcp/activity.js";
import { BridgeGate } from "../src/mcp/bridge-gate.js";
import { createServer, ENGINE_VERSION, toToolError, Tools } from "../src/mcp/index.js";
import { getWriteStatus } from "../src/mcp/tools-write-status.js";
import { loadDefaultParamMap } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { FakePlugin, type FakeHandler } from "./helpers/fake-plugin.js";
import { LightroomSim } from "./helpers/lightroom-sim.js";

type Json = Record<string, unknown>;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let tmp: string;
let plugin: FakePlugin;
let lr: LightroomSim;
let bridge: BridgeClient;
let tools: Tools;
let mcp: Client;
let changed: EngineChange | null;

const makeTools = (client: BridgeClient, ensureBridge: (ms?: number) => Promise<void>): Tools =>
  new Tools({ client, map: loadDefaultParamMap(), previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map: loadDefaultParamMap(), userDir: path.join(tmp, "intents") }), sessionLogDir: path.join(tmp, "sessions"), engineVersion: ENGINE_VERSION, ensureBridge, historyPrefix: "AVG test", journal: new WriteJournal(path.join(tmp, "writes.jsonl")), engineChange: () => changed });

beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-status-"));
  mkdirSync(path.join(tmp, "previews"));
  changed = null;
  plugin = await FakePlugin.start();
  lr = new LightroomSim(path.join(tmp, "previews"));
  lr.install(plugin);
  bridge = new BridgeClient({ commandPort: plugin.commandPort, eventPort: plugin.eventPort, connectGapMs: 5, reconnectMs: 30, readToken: () => plugin.token });
  bridge.start();
  tools = makeTools(bridge, () => bridge.waitConnected(2000).then(() => undefined));
  const [app, engine] = InMemoryTransport.createLinkedPair();
  await createServer(tools, { deadlineMs: DEADLINE_MS }).connect(engine);
  mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(app);
});

afterEach(async () => {
  await mcp.close();
  bridge.stop();
  await plugin.close();
  rmSync(tmp, { recursive: true, force: true });
});

const callMcp = async (name: string, args: Json = {}): Promise<Json> => {
  const res = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }> };
  return JSON.parse(res.content.find((c) => c.type === "text")?.text ?? "{}") as Json;
};
/** Every call of this plugin command takes `ms` longer; `runs` counts them. */
function slow(command: string, ms: number): { runs: number } {
  const real = plugin.handlers.get(command) as FakeHandler;
  const seen = { runs: 0 };
  plugin.handlers.set(command, async (p, id) => {
    seen.runs++;
    await sleep(ms);
    return real(p, id);
  });
  return seen;
}

it("says what Lightroom does, and a status call in between does not lose the sheet", async () => {
  const renders = slow("export_preview", 1500);
  const sheet = { uuids: ["SIM-UUID"], quality: "exact" };
  const pending = await callMcp("lr_get_contact_sheet", sheet);
  expect(pending).toMatchObject({ ok: true, pending: true, tool: "lr_get_contact_sheet", lightroom: "connected", running: [{ command: "export_preview", seconds: expect.any(Number) }] });
  expect(pending["next"]).toMatch(/still working on this: export_preview, for \d+ s so far .* Call lr_get_contact_sheet again with exactly the same arguments/);
  const status = await callMcp("lr_get_write_status");
  expect(status["now"]).toEqual({ lightroom: "connected", running: [{ command: "export_preview", seconds: expect.any(Number) }], calls: [{ tool: "lr_get_contact_sheet", seconds: expect.any(Number), state: "running" }] });
  await sleep(1600);
  expect((await callMcp("lr_get_write_status"))["now"]).toMatchObject({ running: [], calls: [{ tool: "lr_get_contact_sheet", state: "result_waiting" }] });
  expect(await callMcp("lr_get_contact_sheet", sheet)).toMatchObject({ cells: [{ uuid: "SIM-UUID" }] });
  expect(renders.runs).toBe(1);
  expect((await callMcp("lr_get_write_status"))["now"]).toEqual({ lightroom: "connected", running: [], calls: [] });
});

it("passes the steps of npm run status:check", async () => {
  slow("export_preview", 1500);
  const steps: Step[] = [];
  await statusSteps({ tools, say: () => undefined, steps, callMcp, pauseMs: 10 });
  expect(steps.map((s) => [s.step, (s.detail as Json)["wrong"]])).toEqual(steps.map((s) => [s.step, []]));
  expect(steps).toHaveLength(3);
});

it("answers within 3 s with Lightroom closed, and tells of another app and of a new engine", async () => {
  const closed = new BridgeClient({ commandPort: 1, eventPort: 1, readToken: () => null });
  const gate = new BridgeGate(closed, () => Promise.resolve({ ok: true, lock: { release: () => Promise.resolve() } } as never));
  const started = performance.now();
  expect((await makeTools(closed, (ms) => gate.ready(ms)).call(getWriteStatus, {})).json).toMatchObject({ now: { lightroom: "not_connected", running: [], calls: [] } });
  expect(performance.now() - started).toBeLessThan(3000);
  closed.stop();
  changed = { running: "1.0.0", on_disk: "1.1.0", note: "restart" };
  const busy = makeTools(closed, () => Promise.reject(Object.assign(toToolError(new Error("x")), { code: "ENGINE_BUSY" })));
  expect((await busy.call(getWriteStatus, {})).json).toMatchObject({ now: { lightroom: "used_by_another_app", engine_changed: changed } });
});

it("words each state", () => {
  expect(activityText({ lightroom: "not_connected", running: [] }, 50)).toContain("not connected");
  expect(activityText({ lightroom: "not_answering", running: [] }, 50)).toContain("a dialog or menu is open");
  expect(activityText({ lightroom: "connected", running: [] }, 50)).toContain("LrC-AVG is still working on this, 50 s so far");
});

it("sees another version or a new build on disk, and nothing in what it cannot read", () => {
  const dist = path.join(tmp, "engine", "dist", "mcp");
  mkdirSync(dist, { recursive: true });
  const [main, pkg] = [path.join(dist, "main.js"), path.join(tmp, "engine", "package.json")];
  writeFileSync(main, "1");
  writeFileSync(pkg, JSON.stringify({ version: "1.0.0" }));
  const started = buildOnDisk(main);
  expect(started.version).toBe("1.0.0");
  expect(engineChanged(started, buildOnDisk(main))).toBeNull();
  utimesSync(main, new Date(), new Date(Date.now() + 5000));
  expect(engineChanged(started, buildOnDisk(main))).toMatchObject({ running: "1.0.0", on_disk: expect.stringMatching(/^1\.0\.0, built again at /) });
  writeFileSync(pkg, JSON.stringify({ version: "1.1.0" }));
  expect(engineChanged(started, buildOnDisk(main))).toMatchObject({ on_disk: "1.1.0", note: expect.stringContaining("start this app again") });
  rmSync(path.join(tmp, "engine"), { recursive: true });
  expect(engineChanged(started, buildOnDisk(main))).toBeNull();
});
