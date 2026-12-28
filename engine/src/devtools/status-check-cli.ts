// `npm run status:check` from the command line (steps: status-check.ts). Run from the repo root with Lightroom open and Claude
// Desktop quit. It writes nothing in Lightroom, so any catalog will do. Result: %TEMP%\LrC-AVG\status-check\<time>\result.json.

import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { WriteJournal } from "../log/index.js";
import { acquireInstanceLock, BridgeGate, createServer, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import type { Json, Step } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { DEADLINE_MS, statusSteps } from "./status-check.js";

async function main(): Promise<number> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = path.join(os.tmpdir(), "LrC-AVG", "status-check", stamp);
  mkdirSync(outDir, { recursive: true });
  const dev = devOverrides();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map: loadDefaultParamMap(), previews: new PreviewService(client), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), journal: new WriteJournal(path.join(outDir, "writes.jsonl")) });
  const [app, engine] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "status-check", version: ENGINE_VERSION });
  const callMcp = async (name: string, args: Json): Promise<Json> => {
    const res = await mcp.callTool({ name, arguments: args });
    const text = (res.content as Array<{ type: string; text?: string }>).find((x) => x.type === "text")?.text;
    return JSON.parse(text ?? "{}") as Json;
  };
  const steps: Step[] = [];
  const r: Record<string, unknown> = { check: "status-check", started: stamp, node: process.version, engine_version: ENGINE_VERSION, steps };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    await createServer(tools, { deadlineMs: DEADLINE_MS }).connect(engine);
    await mcp.connect(app);
    await statusSteps({ tools, say: (l) => console.log(l), steps, callMcp });
  } catch (err) {
    r["errors"] = [describeError(err)];
    console.log(`Stopped: ${describeError(err)}`);
  } finally {
    await mcp.close();
    await gate.release();
  }
  const failed = steps.filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && steps.length > 0 && failed.length === 0;
  Object.assign(r, { failed, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(outDir, "result.json");
  writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  console.log(`status-check: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  console.log(`Result saved automatically: ${redactHome(file, os.homedir())}`);
  return worked ? 0 : 1;
}

main().then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err));
    process.exitCode = 1;
  },
);
