// `npm run syncmasks:check` from the command line (the steps are in syncmasks-check.ts). Run from the repo root with
// Lightroom Classic 16 open on a catalog that `npm run catalog:throwaway` marked, the plugin of this build loaded, and
// Claude Desktop quit (this takes the engine's instance lock). It copies three raws (--fixtures <folder>) into a
// folder beside that catalog, imports them and leaves them there: taking photos out can make Lightroom ask. Results:
// %TEMP%\LrC-AVG\syncmasks-check\<time>\ (syncmasks_check.json and the renders).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient, BridgeError } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call, type Step } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { runSyncMasks } from "./syncmasks-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "syncmasks-check", stamp);
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
/** A (the source), B and C, as batch:probe names them: different pictures with sky. */
const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80099.NEF", "20260906-_OZ80005.NEF"];
const redact = (v: unknown): string => `${redactHome(JSON.stringify(v, null, 2), os.homedir())}\n`;

/** This build's plugin refuses an empty write as bad_request, an older one does not know the command; nothing is written. */
async function requireCommand(client: BridgeClient): Promise<void> {
  const err: unknown = await client.request("apply_settings_ai", { settings: {}, history_name: "AVG sync" }).then(() => null, (e: unknown) => e);
  if (err instanceof BridgeError && err.code === "bad_request") return;
  throw new Error(`Lightroom does not run this build's plugin (${err === null ? "no refusal" : describeError(err)}): File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Nothing was written.`);
}

async function main(say: (l: string) => void): Promise<number> {
  const lost = SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Nothing was written.`);
  say("Masks in sync: about two minutes, no questions. Do not click in Lightroom until it is done.");
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-syncmasks-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(OUT, { recursive: true });
  const steps: Step[] = [];
  const r: Record<string, unknown> = { check: "syncmasks-check", started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    if (!/^(1[6-9]|[2-9]\d)\./.test(client.hello()?.lrc_version ?? "")) throw new Error(`Lightroom ${client.hello()?.lrc_version} is open; this needs 16 or later. Nothing was written.`);
    await requireCommand(client);
    const folder = path.join(path.dirname(client.hello()?.catalog_path ?? ""), `syncmasks-${stamp}`);
    mkdirSync(folder);
    const names = SOURCES.map((_, i) => `AVGSM-${stamp.slice(5, 19)}-${"abc"[i]}.NEF`);
    for (const [i, f] of SOURCES.entries()) copyFileSync(path.join(FIXTURES, f), path.join(folder, names[i] as string));
    const imported = await call(tools, "lr_import_photos", { source: folder });
    const got = (imported["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
    const [a, b, c] = names.map((n) => got.find((g) => path.basename(g.path) === n)?.uuid);
    if (!a || !b || !c) throw new Error(`the import did not bring every raw in: ${JSON.stringify(imported).slice(0, 600)}`);
    Object.assign(r, { folder, photos: { a, b, c } });
    await runSyncMasks({ client, previews, map, out: OUT, stamp, say }, tools, { a, b, c }, steps);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = steps.filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && failed.length === 0;
  Object.assign(r, { steps, failed, headline: worked ? "WORKED" : "FAILED" });
  writeFileSync(path.join(OUT, "syncmasks_check.json"), redact(r));
  say(`Masks in sync check: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Results saved automatically: ${redactHome(path.join(OUT, "syncmasks_check.json"), os.homedir())}`);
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
