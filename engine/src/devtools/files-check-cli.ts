// `npm run files:check` from the command line (the parts are in files-check.ts; `-- --only 346,423` runs some of them). Run
// from the repo root with Lightroom open on a catalog that `npm run catalog:throwaway` marked, the plugin of this build
// loaded, and Claude Desktop quit (this takes the engine's instance lock). It copies two raws (--fixtures <folder>) into a
// folder under %TEMP%\LrC-AVG\files-check\, imports the copies, takes them out of the catalog again and deletes the folder.
// Results: %TEMP%\LrC-AVG\files-check\<time>\files_check.json.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { importRaws, PARTS, runFiles, SOURCES } from "./files-check.js";
import { call, verdict, type Json, type Step } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "files-check", stamp);
const WORK = path.join(OUT, "work");
const RUN = `AVGFC-${stamp.slice(5, 19)}`;
const option = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const FIXTURES = path.resolve(option("--fixtures") ?? "fixtures");
const ONLY = option("--only")?.split(",").map((s) => s.trim().replace(/^#/, "")) ?? Object.keys(PARTS);

/** Takes this run's photos out of the catalog, then deletes its folder; the folder stays while a photo may be in the catalog. */
async function putBack(tools: Tools): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: RUN, limit: 100, include_virtual_copies: true });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const uuids = (found["photos"] as Json[]).map((p) => p["uuid"]);
  const answer = uuids.length > 0 ? await call(tools, "lr_remove_photos", { uuids, confirm: true }) : null;
  if (answer && answer["status"] !== "removed") return { ok: false, answer };
  rmSync(WORK, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(WORK), answer };
}

async function main(say: (l: string) => void): Promise<number> {
  const lost = SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Nothing was written.`);
  const unknown = ONLY.filter((k) => !(k in PARTS));
  if (unknown.length > 0) throw new Error(`--only takes ${Object.keys(PARTS).join(", ")}, not ${unknown.join(", ")}. Nothing was written.`);
  say(`Files check (issues ${ONLY.join(", ")}): a few minutes, no questions. Do not click in Lightroom until it is done.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-files-")), exportRecordDir: path.join(OUT, "records"), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(WORK, { recursive: true });
  const steps: Step[] = [];
  const r: Record<string, unknown> = { check: "files-check", parts: ONLY, started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  let writes = false;
  let back = { ok: true, answer: null as unknown };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    writes = true;
    const raws = await importRaws(tools, FIXTURES, WORK, RUN);
    await runFiles({ tools, client, say, steps, dir: WORK, run: RUN, raws }, ONLY);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the check's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(tools).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    } else rmSync(WORK, { recursive: true, force: true });
    await gate.release();
  }
  const v = verdict(steps, [], back.ok);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps, put_back: back, lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT, "files_check.json");
  writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  say("");
  for (const line of v.lines) say(`  ${line}`);
  say(`Files check: ${worked ? "WORKED" : "FAILED"}`);
  say(`put back: ${back.ok ? "YES" : "NO"}`);
  if (!back.ok) say(`  Photos whose names start with ${RUN} may still be in the catalog.`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  say('Nothing to copy. Tell Claude Code "done".');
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
