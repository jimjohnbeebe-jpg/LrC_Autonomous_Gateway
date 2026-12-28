// `npm run import-files:check` from the command line (the steps are in import-files-check.ts). Run from the repo root with
// Lightroom open on a catalog that `npm run catalog:throwaway` marked, the plugin of this build loaded, and Claude Desktop
// quit (this takes the engine's instance lock). It copies three raws (--fixtures <folder>) into a folder under
// %TEMP%\LrC-AVG\import-files-check\, imports the copies, takes them out of the catalog again and deletes the folder.
// Results: %TEMP%\LrC-AVG\import-files-check\<time>\import_files_check.json.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { requireImportPresets } from "../mcp/import-presets.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { runImportFiles, SOURCES } from "./import-files-check.js";
import { call, verdict, type Json, type Step } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "import-files-check", stamp);
const PHOTOS = path.join(OUT, "photos");
const RUN = `AVGIF-${stamp.slice(5, 19)}`;
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");

/** Takes this run's photos out of the catalog, then deletes its folder; the folder stays while a photo may be in the catalog. */
async function putBack(tools: Tools): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: RUN, limit: 100 });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const uuids = (found["photos"] as Json[]).map((p) => p["uuid"]);
  const answer = uuids.length > 0 ? await call(tools, "lr_remove_photos", { uuids, confirm: true }) : null;
  if (answer && answer["status"] !== "removed") return { ok: false, answer };
  rmSync(PHOTOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(PHOTOS), answer };
}

async function main(say: (l: string) => void): Promise<number> {
  const lost = SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Nothing was written.`);
  say("Sidecars and import presets: a few minutes, no questions. Do not click in Lightroom until it is done.");
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-import-files-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(PHOTOS, { recursive: true });
  const steps: Step[] = [];
  const r: Record<string, unknown> = { check: "import-files-check", started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  let writes = false;
  let back = { ok: true, answer: null as unknown };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    await requireImportPresets(client); // an older plugin is refused, nothing written
    writes = true;
    await runImportFiles({ tools, client, map, say, steps, fixtures: FIXTURES, dir: PHOTOS, run: RUN });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the check's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(tools).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    } else rmSync(PHOTOS, { recursive: true, force: true });
    await gate.release();
  }
  const v = verdict(steps, [], back.ok);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps, put_back: back, lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT, "import_files_check.json");
  writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  say("");
  for (const line of v.lines) say(`  ${line}`);
  say(`Import files check: ${worked ? "WORKED" : "FAILED"}`);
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
