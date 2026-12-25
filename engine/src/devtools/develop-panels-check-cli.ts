// `npm run develop-panels:check` (GitHub issue #309 group 2): the new Develop tools in Lightroom, in one run (the steps
// are in develop-panels-check.ts). Run from the repo root with Lightroom open on a catalog that `npm run
// catalog:throwaway` marked (or pass -- --i-know), the plugin of this build loaded, and Claude Desktop quit (this takes
// the engine's instance lock). It imports copies of two fixtures NEFs and a chart it draws, from a folder of its own
// under %TEMP%\LrC-AVG\develop-panels-check\, makes one virtual copy, asks Jim to paint two spots, runs the steps,
// removes its photos from the catalog and deletes the folder. Results and renders stay in run-<time>\ there.
// -- --skip upright,ranges leaves out groups that an earlier run already passed. --build <commit> is required: another
// build in this folder is refused before anything is sent. --probe (`npm run develop-panels:probe`) runs
// develop-panels-probe.ts's steps in place of the check's, without a question.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { chart } from "./develop-panels-chart.js";
import { runSteps, skipped, type Check, type Photos } from "./develop-panels-check.js";
import { requireBuild, runProbe } from "./develop-panels-probe.js";
import { call, verdict } from "./library-check.js";
import { ask } from "./mask-carry-probe.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const run = stamp.slice(5, 19);
const BASE = path.join(os.tmpdir(), "LrC-AVG", "develop-panels-check");
const OUT_DIR = path.join(BASE, `run-${stamp}`);
const PHOTOS_DIR = path.join(BASE, `photos-${stamp}`);
const SOURCES = ["20260906-_OZ80005.NEF", "20260907-_OZ80093.NEF"].map((f) => path.join(process.cwd(), "fixtures", f));
const NEW_TOOLS = "Lightroom runs an older LrC-AVG plugin: File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Nothing was written.";

/** The check's photos: `uuids` grows as they are made, so the put-back knows them if this stops half way. */
async function makePhotos(tools: Tools, uuids: string[]): Promise<Photos> {
  if (SOURCES.some((f) => !existsSync(f))) throw new Error("run this from D:\\Developer\\LrC_Autonomous_Gateway, which has the fixtures folder. Nothing was written.");
  mkdirSync(PHOTOS_DIR, { recursive: true });
  const names = [`AVG${run}-1-hills.NEF`, `AVG${run}-2-rocks.NEF`, `AVG${run}-3-chart.JPG`] as const;
  for (const [i, from] of SOURCES.entries()) copyFileSync(from, path.join(PHOTOS_DIR, names[i] as string));
  writeFileSync(path.join(PHOTOS_DIR, names[2]), await chart());
  const j = await call(tools, "lr_import_photos", { source: PHOTOS_DIR });
  const imported = (j["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
  uuids.push(...imported.map((p) => p.uuid));
  const [hills, rocks, drawn] = names.map((n) => imported.find((p) => path.basename(p.path) === n)?.uuid);
  if (!hills || !rocks || !drawn) throw new Error(`the import did not bring all three photos in: ${JSON.stringify(j)}`);
  const copies = await call(tools, "lr_create_virtual_copies", { uuids: [drawn], copy_name: "AVG develop-panels check" });
  const chartCopy = (copies["photos"] as Array<{ copy_uuid: string | null }> | undefined)?.[0]?.copy_uuid;
  if (!chartCopy) throw new Error(`no virtual copy was made: ${JSON.stringify(copies)}`);
  uuids.push(chartCopy);
  return { hills, rocks, chart: drawn, chartCopy, rocksName: names[1] };
}

/** The photos out of the catalog, then their folder deleted; the files stay while a photo may still need them. */
async function putBack(tools: Tools, uuids: string[]): Promise<{ ok: boolean; answer: unknown }> {
  let answer: Record<string, unknown> | null = null;
  if (uuids.length > 0) {
    answer = await call(tools, "lr_remove_photos", { uuids, confirm: true });
    if (answer["status"] !== "removed") return { ok: false, answer };
  } else if (existsSync(PHOTOS_DIR)) {
    answer = await call(tools, "lr_search_photos", { filename: `AVG${run}` });
    if (answer["count"] !== 0) return { ok: false, answer };
  }
  rmSync(PHOTOS_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(PHOTOS_DIR), answer };
}

async function main(say: (l: string) => void): Promise<number> {
  const argv = process.argv.slice(2);
  const [build, skip, probe] = [requireBuild(argv), skipped(argv), argv.includes("--probe")];
  const title = probe ? "Develop panels probe" : "Develop panels check";
  say(`${title}, build ${build.slice(0, 7)}`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-develop-panels-check-")), engineVersion: ENGINE_VERSION, ensureBridge: (waitMs) => gate.ready(waitMs), hud: false });
  mkdirSync(OUT_DIR, { recursive: true });
  const r: Record<string, unknown> = { check: probe ? "develop-panels-probe" : "develop-panels-check", build, started: stamp, node: process.version, engine_version: ENGINE_VERSION, skipped: skip };
  const uuids: string[] = [];
  const steps: Check["steps"] = [];
  const answers: string[] = [];
  const render = async (uuid: string, label: string): Promise<Buffer> => {
    const { jpeg } = await previews.render({ photoUuid: uuid, longEdge: 1600, quality: 90 });
    writeFileSync(path.join(OUT_DIR, `${label}.jpg`), jpeg);
    return jpeg;
  };
  let back = { ok: false, answer: null as unknown };
  let connected = false;
  try {
    await gate.ready();
    requireThrowaway(client);
    connected = true;
    const hello = client.hello();
    Object.assign(r, { plugin_version: hello?.plugin_version, lrc_version: hello?.lrc_version });
    say(`Importing three photos: do not click in Lightroom until ${probe ? "this window says WORKED or FAILED" : "the question comes"}.`);
    const photos = await makePhotos(tools, uuids);
    // An older plugin does not know list_spots; anything else it answers is the steps' business.
    if ((await call(tools, "lr_spots", { uuid: photos.rocks, action: "list" }))["code"] === "FEATURE_UNAVAILABLE") throw new Error(NEW_TOOLS);
    const c: Check = {
      tools, photos, outDir: OUT_DIR, render, say, steps, answers,
      select: (uuid) => client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 }),
      ask: async (q) => {
        const a = await ask(q);
        say("Thank you. The rest runs by itself: do not click in Lightroom until this window says WORKED or FAILED.");
        return a;
      },
    };
    if (probe) Object.assign(r, await runProbe(c));
    else await runSteps(c, skip);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (connected) {
      say("Removing the check's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(tools, uuids).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    }
    await gate.release();
  }
  const v = verdict(steps, answers, back.ok);
  if (skip.length > 0) v.lines.push(`left out, asked with --skip: ${skip.join(", ")}`);
  for (const s of (r["not_run"] as string[] | undefined) ?? []) v.lines.push(`--  ${s}: not run`);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps, answers, put_back: back, lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT_DIR, "develop_panels_check.json");
  writeFileSync(file, redactHome(JSON.stringify(r, null, 2), os.homedir()) + "\n");
  say("");
  for (const line of v.lines) say(`  ${line}`);
  say("");
  say(`${title}: ${worked ? "WORKED" : "FAILED"}`);
  say(`put back: ${back.ok || !connected ? "YES" : "NO"}`);
  if (connected && !back.ok) say(`  Photos whose names start with AVG${run} may still be in the catalog: select them in the Library grid, Photo > Remove Photos..., Remove from Lightroom.`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  say('Nothing to copy. Tell Claude Code "done".');
  return worked ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows
// [inference from a Phase 1 dry run on 2026-09-26; phase1-check-cli.ts].
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err)); // a wrong build or --skip name: nothing was sent
    process.exitCode = 1;
  },
);
