// `npm run review:check` (GitHub issue #309 group 3): the culling, compare, batch review and delivery tools in Lightroom,
// in one run that asks nothing (the steps are in review-check.ts). Run from the repo root with Lightroom open on a
// catalog that `npm run catalog:throwaway` marked (or pass -- --i-know), the plugin of this build loaded, and Claude
// Desktop quit (this takes the engine's instance lock). It imports three raws (one of them twice) and two JPEGs it draws,
// from a folder of its own under %TEMP%\LrC-AVG\review-check\, runs the steps, removes every photo and virtual copy of
// this run from the catalog and deletes the folder. Results and renders stay in run-<time>\ there. --build <commit> is
// required: another build in this folder is refused before anything is sent.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { requireBuild } from "./develop-panels-probe.js";
import { call, verdict } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { runSteps, scene, walls, type Check, type Photos } from "./review-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const run = stamp.slice(5, 19);
const BASE = path.join(os.tmpdir(), "LrC-AVG", "review-check");
const OUT_DIR = path.join(BASE, `run-${stamp}`);
const PHOTOS_DIR = path.join(BASE, `photos-${stamp}`);
const SOURCES = ["20260906-_OZ80005.NEF", "20260907-_OZ80093.NEF"].map((f) => path.join(process.cwd(), "fixtures", f));
const NEW_TOOLS = "Lightroom runs an older LrC-AVG plugin: File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Its five photos are taken out again.";

/** The check's photos: `uuids` grows as they are made, so the put-back knows them if this stops half way. */
async function makePhotos(tools: Tools, uuids: string[]): Promise<Photos & { rocksName: string }> {
  if (SOURCES.some((f) => !existsSync(f))) throw new Error("run this from D:\\Developer\\LrC_Autonomous_Gateway, which has the fixtures folder. Nothing was written.");
  mkdirSync(PHOTOS_DIR, { recursive: true });
  const names = { hills: `AVG${run}-1-hills.NEF`, twin: `AVG${run}-2-twin.NEF`, rocks: `AVG${run}-3-rocks.NEF`, scene: `AVG${run}-4-scene.JPG`, walls: `AVG${run}-5-walls.JPG` };
  const [hills, rocks] = SOURCES as [string, string];
  for (const [from, to] of [[hills, names.hills], [hills, names.twin], [rocks, names.rocks]] as const) copyFileSync(from, path.join(PHOTOS_DIR, to));
  writeFileSync(path.join(PHOTOS_DIR, names.scene), await scene());
  writeFileSync(path.join(PHOTOS_DIR, names.walls), await walls());
  const j = await call(tools, "lr_import_photos", { source: PHOTOS_DIR });
  const imported = (j["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
  uuids.push(...imported.map((p) => p.uuid));
  const photos = Object.entries(names).map(([k, n]) => [k, imported.find((p) => path.basename(p.path) === n)?.uuid]);
  if (photos.some(([, uuid]) => !uuid)) throw new Error(`the import did not bring all five photos in: ${JSON.stringify(j)}`);
  return { ...(Object.fromEntries(photos) as Photos), rocksName: names.rocks };
}

/** This run's photos, and any virtual copy of them still there, out of the catalog, then their folder deleted; the files stay while a photo may still need them. */
async function putBack(tools: Tools, uuids: string[]): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: `AVG${run}`, limit: 100 });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const all = [...new Set([...uuids, ...(found["photos"] as Array<{ uuid: string }>).map((p) => p.uuid)])];
  const answer = all.length > 0 ? await call(tools, "lr_remove_photos", { uuids: all, confirm: true }) : null;
  if (answer && answer["status"] !== "removed") return { ok: false, answer };
  rmSync(PHOTOS_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(PHOTOS_DIR), answer };
}

async function main(say: (l: string) => void): Promise<number> {
  const argv = process.argv.slice(2);
  const build = requireBuild(argv);
  say(`Review check, build ${build.slice(0, 7)}`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-review-check-")), engineVersion: ENGINE_VERSION, ensureBridge: (waitMs) => gate.ready(waitMs), hud: false });
  mkdirSync(OUT_DIR, { recursive: true });
  const r: Record<string, unknown> = { check: "review-check", build, started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  const uuids: string[] = [];
  const steps: Check["steps"] = [];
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
    say("Importing five photos: do not click in Lightroom until this window says WORKED or FAILED.");
    const { rocksName, ...photos } = await makePhotos(tools, uuids);
    const read = await client.request("get_metadata", { photo_uuid: photos.hills });
    if (read.capture_seconds === undefined) throw new Error(NEW_TOOLS);
    await runSteps({ tools, photos, prefix: `AVG${run}`, rocksName, outDir: OUT_DIR, client, render, say, steps });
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
  const v = verdict(steps, [], back.ok);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps, put_back: back, lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT_DIR, "review_check.json");
  writeFileSync(file, redactHome(JSON.stringify(r, null, 2), os.homedir()) + "\n");
  say("");
  for (const line of v.lines) say(`  ${line}`);
  say("");
  say(`Review check: ${worked ? "WORKED" : "FAILED"}`);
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
    console.error(describeError(err)); // a wrong build: nothing was sent
    process.exitCode = 1;
  },
);
