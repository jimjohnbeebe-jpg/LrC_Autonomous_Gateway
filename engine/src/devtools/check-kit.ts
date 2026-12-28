// What an unattended Lightroom check shares: connect, refuse a catalog that is not marked as throwaway, run the steps, save
// one JSON file and say WORKED or FAILED. A check passes its name and its steps; it asks nothing.
// Results: %TEMP%\LrC-AVG\<name>\<time>\result.json.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, TOOL_DEFS, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { withCallContext } from "../mcp/call-context.js";
import { isReadOnly } from "../mcp/profiles.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call, type Json, type Step, type StepLog } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

export type CheckRun = StepLog & { client: BridgeClient; tools: Tools; catalogPath: string; outDir: string; stamp: string };

/** A tool's answer as over MCP: the call is known to change something when the tool can (server.ts). */
export function callTool(tools: Tools, name: string, args: Json): Promise<Json> {
  const def = TOOL_DEFS.find((d) => d.name === name);
  return withCallContext({ progressToken: false, ...(def && !isReadOnly(def) ? { changes: name } : {}) }, () => call(tools, name, args));
}

async function main(name: string, steps: (c: CheckRun) => Promise<void>, say: (l: string) => void): Promise<number> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join(os.tmpdir(), "LrC-AVG", name, stamp);
  mkdirSync(outDir, { recursive: true });
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-check-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  const done: Step[] = [];
  const r: Record<string, unknown> = { check: name, started: stamp, node: process.version, engine_version: ENGINE_VERSION, steps: done };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    await steps({ client, tools, say, steps: done, outDir, stamp, catalogPath: client.hello()?.catalog_path ?? "" });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = done.filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && done.length > 0 && failed.length === 0;
  Object.assign(r, { failed, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(outDir, "result.json");
  writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  say(`${name}: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Result saved automatically: ${redactHome(file, os.homedir())}`);
  return worked ? 0 : 1;
}

/** Runs a check from its CLI file. exitCode, not process.exit(): exiting at once can cut off the last lines on Windows (phase1-check-cli.ts). */
export function runCheckCli(name: string, steps: (c: CheckRun) => Promise<void>): void {
  main(name, steps, (line) => console.log(line)).then(
    (code) => { process.exitCode = code; },
    (err: unknown) => {
      console.error(describeError(err));
      process.exitCode = 1;
    },
  );
}
