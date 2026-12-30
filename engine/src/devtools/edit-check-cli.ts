// `npm run edit:check -- <check> --fixtures <folder>`: one Lightroom check of the color and editing features, unattended.
// <check> names its steps file, edit-check-<check>.ts, which exports SOURCES (the fixtures it needs) and run(). Run from the
// repo root with Lightroom Classic 16 open on a catalog that `npm run catalog:throwaway` marked, the plugin of this build
// loaded and Claude Desktop quit (this takes the engine's instance lock). It copies the fixtures into a folder beside that
// catalog, imports the copies and leaves them there: taking photos out can make Lightroom ask. It asks nothing.
// Results: %TEMP%\LrC-AVG\edit-check\<check>-<time>\edit_check.json.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { MemoryStore } from "../memory/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import type { EditSteps } from "./edit-check.js";
import { call, type Step } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const NAME = process.argv[2] ?? "";
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");

async function steps(): Promise<EditSteps> {
  const file = new URL(`./edit-check-${NAME}.js`, import.meta.url);
  if (!/^[a-z][a-z-]*$/.test(NAME) || NAME === "cli" || !existsSync(fileURLToPath(file))) throw new Error(`"${NAME}" is not a check: npm run edit:check -- <check> --fixtures <folder>. Nothing was written.`);
  return (await import(file.href)) as EditSteps;
}

async function main(say: (l: string) => void): Promise<number> {
  const check = await steps();
  const lost = check.SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Nothing was written.`);
  say(`Edit check "${NAME}": no questions. Do not click in Lightroom until it is done.`);
  const out = path.join(os.tmpdir(), "LrC-AVG", "edit-check", `${NAME}-${stamp}`);
  mkdirSync(out, { recursive: true });
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  // A memory of this run's own, beside its session logs: a check never reads or writes the user's (issue #482).
  const logDir = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-edit-"));
  const memory = new MemoryStore(mkdtempSync(path.join(os.tmpdir(), "lrc-avg-edit-memory-")));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: logDir, memory, sweepMemory: () => void memory.sweep(logDir), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  const done: Step[] = [];
  const r: Record<string, unknown> = { check: `edit-check ${NAME}`, started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  const t0 = performance.now();
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    if (!/^(1[6-9]|[2-9]\d)\./.test(client.hello()?.lrc_version ?? "")) throw new Error(`Lightroom ${client.hello()?.lrc_version} is open; this needs 16 or later. Nothing was written.`);
    const folder = path.join(path.dirname(client.hello()?.catalog_path ?? ""), `edit-${NAME}-${stamp}`);
    mkdirSync(folder);
    const names = check.SOURCES.map((f, i) => `AVGEDIT-${stamp.slice(5, 19)}-${i + 1}${path.extname(f)}`);
    for (const [i, f] of check.SOURCES.entries()) copyFileSync(path.join(FIXTURES, f), path.join(folder, names[i] as string));
    const answer = await call(tools, "lr_import_photos", { source: folder });
    const got = (answer["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
    const uuids = names.map((n) => got.find((g) => path.basename(g.path) === n)?.uuid).filter((u) => u !== undefined);
    if (uuids.length !== names.length) throw new Error(`the import did not bring every photo in: ${JSON.stringify(answer).slice(0, 600)}`);
    Object.assign(r, { folder, uuids });
    await check.run({ client, map, tools, stamp, say, steps: done, uuids });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = done.filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && done.length > 0 && failed.length === 0;
  Object.assign(r, { steps: done, failed, ms: Math.round(performance.now() - t0), headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(out, "edit_check.json");
  writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  say(`Edit check "${NAME}": ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  return worked ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err));
    process.exitCode = 1;
  },
);
