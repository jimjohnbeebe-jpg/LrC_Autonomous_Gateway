// `npm run ai-panels:probe -- --fixtures <folder>` (GitHub issues #355 and #356): what Lightroom's Reflection Removal and
// Enhance panels do when driven from the plugin, one call at a time (ai-panels-probe.ts, ai-panels-cases.ts), and whether
// lr_set_reflection_removal does as asked. Run from the repo root with Lightroom 15.3 or later open on the checks
// catalog, this branch's plugin loaded and Claude Desktop quit. It asks nothing. It imports its own copies of fixture
// photos and removes them again, those an earlier run left included. The renders are kept beside the results.
// With --reflection only the two parts on Reflection Removal run.
// Report: docs\reports\phase11\AI-PANELS-356.md.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient, BridgeError } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { PHOTOS, runCases, type Uuids } from "./ai-panels-cases.js";
import { headline, PACE, type Rig } from "./ai-panels-probe.js";
import { catalogRefusal } from "./develop-write-probe.js";
import { call, type Json } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const PREFIX = `AVGpanels${stamp.slice(5, 19)}`;
const ROOT = path.join(os.tmpdir(), "LrC-AVG", "ai-panels-probe");
const [OUT, PHOTOS_DIR] = [path.join(ROOT, `run-${stamp}`), path.join(ROOT, `photos-${stamp}`)];
/** The names every run gives its photos. */
const OURS = /^AVGpanels\d\d-\d\dT\d\d-\d\d-\d\d-[a-z]+\.(NEF|jpg)$/;
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const REFLECTION_ONLY = process.argv.includes("--reflection");
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
/** A large raw's full-size export at twice its size may take this long [inference]. */
const EXPORT_TIMEOUT_MS = 300_000;

async function importCopies(tools: Tools): Promise<Uuids> {
  mkdirSync(PHOTOS_DIR, { recursive: true });
  const name = ([part, file]: [string, string]): string => `${PREFIX}-${part}${path.extname(file)}`;
  const parts = Object.entries(PHOTOS);
  for (const p of parts) copyFileSync(path.join(FIXTURES, p[1]), path.join(PHOTOS_DIR, name(p)));
  const answer = await call(tools, "lr_import_photos", { source: PHOTOS_DIR });
  return Object.fromEntries(parts.map((p) => {
    const found = rows(answer, "imported").find((i) => path.basename(String(i["path"])) === name(p))?.["uuid"];
    if (typeof found !== "string") throw new Error(`the import did not bring every photo in: ${JSON.stringify(answer).slice(0, 600)}`);
    return [p[0], found];
  })) as Uuids;
}

/** Whether this probe's photos and their files are gone, those an earlier run left included (as develop-write-probe-cli.ts). */
async function putBack(client: BridgeClient, tools: Tools): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: "AVGpanels", limit: 100 });
  if (!Array.isArray(found["photos"]) || found["has_more"] === true) return { ok: false, answer: found };
  const other = catalogRefusal(client.hello()?.catalog_path); // Lightroom may have been restarted into another catalog
  if (other) return { ok: false, answer: other };
  const ours = rows(found, "photos").filter((p) => OURS.test(String(p["filename"])));
  const folders = new Set([PHOTOS_DIR, ...ours.map((p) => path.dirname(String(p["path"])))].filter((d) => path.dirname(d) === ROOT && path.basename(d).startsWith("photos-")));
  const answer = ours.length > 0 ? await call(tools, "lr_remove_photos", { uuids: ours.map((p) => p["uuid"]), confirm: true }) : null;
  if (answer !== null && answer["status"] !== "removed") return { ok: false, answer };
  for (const d of folders) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(PHOTOS_DIR), answer };
}

/** An older plugin, or a Lightroom before 15.3, said before anything is imported: the spike looks for the photo only after both. */
async function requireSpike(client: BridgeClient): Promise<void> {
  await client.request("enhance_probe", { photo_uuid: "none" }).catch((err: unknown) => {
    if (err instanceof BridgeError && err.code === "unknown_command") throw new Error("the plugin loaded in Lightroom is older than this probe: File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Nothing was written.");
    if (err instanceof BridgeError && err.code === "feature_unavailable") throw new Error(`${err.message}. Nothing was written.`);
    if (!(err instanceof BridgeError)) throw err;
  });
}

async function main(say: (l: string) => void): Promise<number> {
  const lost = [...new Set(Object.values(PHOTOS))].filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Give the folder with --fixtures <folder>. Nothing was written.`);
  say(`AI panels probe: about ${REFLECTION_ONLY ? 10 : 20} minutes, no questions. Do not click in Lightroom until it is done.`);
  say(REFLECTION_ONLY ? "Two parts: Reflection Removal through the panel, and the new tool." : "Four parts: Reflection Removal through the panel, the new tool, Raw Details with Denoise and Super Resolution, and Super Resolution on a cropped photo with a mask.");
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client, { exportTimeoutMs: EXPORT_TIMEOUT_MS });
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-ai-panels-probe-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(OUT, { recursive: true });
  const r: Record<string, unknown> = { check: "ai-panels-probe", started: stamp, engine_version: ENGINE_VERSION };
  const rig: Rig = { client, previews, map, out: OUT, stamp, say, tools, rows: [], pace: PACE };
  let stopped: string[] = [];
  let writes = false;
  let back = { ok: true, answer: null as unknown };
  try {
    await gate.ready();
    r["hello"] = client.hello();
    const why = catalogRefusal(client.hello()?.catalog_path);
    if (why) throw new Error(why);
    await requireSpike(client);
    writes = true;
    stopped = await runCases(rig, await importCopies(tools), REFLECTION_ONLY);
  } catch (err) {
    stopped = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the probe's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(client, tools).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    }
    await gate.release();
  }
  const { worked, line } = headline(rig.rows, stopped);
  Object.assign(r, { rows: rig.rows, stopped, put_back: back, headline: line });
  const file = path.join(OUT, "ai_panels_probe.json");
  writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  say("");
  for (const x of rig.rows.filter((x) => x.ok === false)) say(`  DIFFERENT ${x.case}, ${x.step}: expected ${x.expected}`);
  for (const s of stopped) say(`  STOPPED ${s}`);
  say(`AI panels probe: ${line}`);
  say(`put back: ${back.ok ? "YES" : "NO: photos whose names start with AVGpanels may still be in the catalog"}`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  say('Nothing to copy. Tell Claude Code "done".');
  return worked && back.ok ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err));
    process.exitCode = 1;
  },
);
