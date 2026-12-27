// `npm run batch:probe -- --fixtures <folder>` from the command line (the steps are in batch-probe.ts; GitHub issue
// #347). Run from the repo root with Lightroom Classic 16 open on a catalog that `npm run catalog:throwaway` marked,
// with this build's plugin loaded and Claude Desktop quit. It asks nothing. It copies five raws into a folder beside
// that catalog, imports them, makes their virtual copies and leaves them all there: taking photos out can make
// Lightroom ask. --offline adds the unavailable-original step, last; Lightroom may show a dialog there, so it is off
// by default. --no-timing leaves out question 2, whose copies take most of the time. Results: %TEMP%\LrC-AVG\batch-probe\<time>\ (batch_probe.json and the renders).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient, BridgeError } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { LAST_TIMING_COPY, runBatchProbe, type Imported, type Step } from "./batch-probe.js";
import { call } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const PREFIX = `AVGbatch${stamp.slice(5, 19)}`;
const OUT = path.join(os.tmpdir(), "LrC-AVG", "batch-probe", stamp);
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const OFFLINE = process.argv.includes("--offline");
const TIMING = !process.argv.includes("--no-timing");
/** A to E: different pictures with sky. */
const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80099.NEF", "20260906-_OZ80005.NEF", "20250413-_OZ81430.NEF", "20260110-_Z8A0173.NEF"];

/** A plugin of this build answers bad_request to an empty list, an older one unknown_command; nothing is written. */
async function requireCommand(client: BridgeClient): Promise<void> {
  const err: unknown = await client.request("batch_probe", { route: "catalog", photo_uuids: [], history_name: "AVG batch probe", update_ai: false }).then(() => null, (e: unknown) => e);
  if (err instanceof BridgeError && err.code === "bad_request") return;
  throw new Error(`Lightroom does not run this build's plugin (${err === null ? "no refusal" : describeError(err)}): load it from this folder (File > Plug-in Manager) and run this again. Nothing was written.`);
}

/** The raws copied beside the catalog and imported; with --offline a sixth, a copy of the first, to move away. */
async function importPhotos(tools: Tools, catalogPath: string): Promise<{ folder: string; photos: Imported }> {
  const folder = path.join(path.dirname(catalogPath), `AVG batch probe ${stamp}`);
  mkdirSync(folder);
  const files = SOURCES.map((source, i) => ({ source, name: `${PREFIX}-${"abcde"[i]}.NEF` }));
  if (OFFLINE) files.push({ source: SOURCES[0] as string, name: `${PREFIX}-off.NEF` });
  for (const f of files) copyFileSync(path.join(FIXTURES, f.source), path.join(folder, f.name));
  const answer = await call(tools, "lr_import_photos", { source: folder });
  const got = (answer["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
  const found = files.map((f) => got.find((g) => path.basename(g.path) === f.name));
  if (found.some((p) => p === undefined)) throw new Error(`the import did not bring every photo in: ${JSON.stringify(answer).slice(0, 600)}`);
  const all = found as Array<{ uuid: string; path: string }>;
  const uuids = all.slice(0, 5).map((p) => p.uuid) as Imported["uuids"];
  const off = OFFLINE ? all[5] : undefined;
  return { folder, photos: { uuids, ...(off ? { off: { uuid: off.uuid, path: off.path } } : {}) } };
}

async function main(say: (l: string) => void): Promise<number> {
  const lost = SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Give the folder with --fixtures <folder>. Nothing was written.`);
  say("Batch probe: a few minutes, no questions. Do not click in Lightroom until it is done.");
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-batch-probe-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(OUT, { recursive: true });
  const r: Record<string, unknown> = { check: "batch-probe", started: stamp, engine_version: ENGINE_VERSION, offline: OFFLINE, timing: TIMING };
  const file = path.join(OUT, "batch_probe.json");
  const save = (): void => writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    if (!/^(1[6-9]|[2-9]\d)\./.test(client.hello()?.lrc_version ?? "")) throw new Error(`Lightroom ${client.hello()?.lrc_version} is open; this needs 16 or later. Nothing was written.`);
    await requireCommand(client);
    const { folder, photos } = await importPhotos(tools, client.hello()?.catalog_path ?? "");
    r["folder"] = folder;
    const names = (n: number): string[] => ["photo 1", "catalog 1", "photo 2", "catalog 2"].map((x) => `AVG batch probe n${n} ${x}`);
    if (TIMING) r["history_to_look"] = { panel: "History, in Develop", open: { [`${PREFIX}-a.NEF`]: [...names(10), ...names(50)], [`the virtual copy "${LAST_TIMING_COPY}" of ${PREFIX}-e.NEF`]: names(50) } };
    const steps: Step[] = await runBatchProbe({ client, previews, map, out: OUT, stamp, say }, photos, (s) => { r["steps"] = s; save(); }, TIMING);
    r["headline"] = steps.length > 0 && steps.every((s) => s.ok) ? "WORKED" : "FAILED";
  } catch (err) {
    Object.assign(r, { errors: [describeError(err)], headline: "FAILED" });
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  save();
  say(`Batch probe: ${String(r["headline"])} (WORKED means every question was measured, not that a route is a go)`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  return r["headline"] === "WORKED" ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err));
    process.exitCode = 1;
  },
);
