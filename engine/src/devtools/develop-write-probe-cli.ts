// `npm run develop-write:probe -- --fixtures <folder>` (GitHub issue #394): does lr_set_develop_settings, writing a photo
// without opening it in Develop, leave it as a write through Develop does (develop-write-probe.ts)? Run from the repo
// root with Lightroom open on the checks catalog, this branch's plugin loaded and Claude Desktop quit. It asks nothing.
// It imports two copies of a photo for each case, writes the same settings to both, one by each route, compares the
// pictures and the stored values, and removes its photos, those an earlier run left included. The renders are kept
// beside the results. Report: docs\reports\phase11\DEVELOP-WRITE-394.md.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { answerOf, CASES, catalogRefusal, lines, measure, type Measured, type Pair, type Rig } from "./develop-write-probe.js";
import { call, type Json } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const PREFIX = `AVGwrite${stamp.slice(5, 19)}`;
const ROOT = path.join(os.tmpdir(), "LrC-AVG", "develop-write-probe");
const [OUT, PHOTOS_DIR] = [path.join(ROOT, `run-${stamp}`), path.join(ROOT, `photos-${stamp}`)];
/** The names every run gives its photos. */
const OURS = /^AVGwrite\d\d-\d\dT\d\d-\d\d-\d\d-[a-z]+-[ab]\.(NEF|jpg)$/;
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);

async function importPairs(rig: Rig): Promise<Pair[]> {
  mkdirSync(PHOTOS_DIR, { recursive: true });
  const name = (p: (typeof CASES)[number], letter: string): string => `${PREFIX}-${p.label}-${letter}${path.extname(p.file)}`;
  for (const p of CASES) for (const letter of ["a", "b"]) copyFileSync(path.join(FIXTURES, p.file), path.join(PHOTOS_DIR, name(p, letter)));
  const answer = await call(rig.tools, "lr_import_photos", { source: PHOTOS_DIR });
  const uuid = (file: string): string => {
    const found = rows(answer, "imported").find((i) => path.basename(String(i["path"])) === file)?.["uuid"];
    if (typeof found !== "string") throw new Error(`the import did not bring every photo in: ${JSON.stringify(answer).slice(0, 600)}`);
    return found;
  };
  return CASES.map(({ file, ...p }) => ({ ...p, develop: uuid(name({ file, ...p }, "a")), direct: uuid(name({ file, ...p }, "b")) }));
}

/** Whether this probe's photos and their files are gone, those an earlier run left included (as mask-copy-probe-cli.ts). */
async function putBack(client: BridgeClient, tools: Tools): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: "AVGwrite", limit: 100 });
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

const MEANING = {
  SAME: "written directly, the photos have the same values and look the same, also after they are opened in Develop",
  DIFFERENT: "written directly, a photo does not end up as the write through Develop leaves it (the lines marked DIFFERENT)",
  FAILED: "the probe did not get far enough to say",
} as const;

function expected(say: (l: string) => void): void {
  say("Develop write probe: about six minutes, no questions. Do not click in Lightroom until it is done.");
  say("Six cases: a new raw, HDR edit mode, a Sky mask, black and white, a raw opened in Develop before (written after a dry run), and a JPEG open in Develop now.");
  say("Expected in each: written directly in about a second, the same values and the same picture as the write through Develop, and both still so once the photo is opened in Develop.");
}

async function main(say: (l: string) => void): Promise<number> {
  const lost = CASES.filter((p) => !existsSync(path.join(FIXTURES, p.file))).map((p) => p.file);
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Give the folder with --fixtures <folder>. Nothing was written.`);
  expected(say);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-develop-write-probe-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(OUT, { recursive: true });
  const r: Record<string, unknown> = { check: "develop-write-probe", started: stamp, engine_version: ENGINE_VERSION };
  const measured: Measured[] = [];
  let writes = false;
  let back = { ok: true, answer: null as unknown };
  try {
    await gate.ready();
    r["hello"] = client.hello();
    const why = catalogRefusal(client.hello()?.catalog_path);
    if (why) throw new Error(why);
    writes = true;
    const rig: Rig = { client, previews, map, out: OUT, stamp, say, tools };
    await measure(rig, await importPairs(rig), measured);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the probe's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(client, tools).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    }
    await gate.release();
  }
  const answer = answerOf(measured, CASES.length);
  Object.assign(r, { measured, put_back: back, headline: answer });
  const file = path.join(OUT, "develop_write_probe.json");
  writeFileSync(file, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  say("");
  for (const line of lines(measured)) say(`  ${line}`);
  say(`Develop write probe: ${answer}: ${MEANING[answer]}`);
  say(`put back: ${back.ok ? "YES" : "NO: photos whose names start with AVGwrite may still be in the catalog"}`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  say('Nothing to copy. Tell Claude Code "done".');
  return answer !== "FAILED" && back.ok ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err));
    process.exitCode = 1;
  },
);
