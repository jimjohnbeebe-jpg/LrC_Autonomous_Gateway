// `npm run audit:check` (GitHub issue #309 group 4): lr_audit_catalog and lr_get_write_status in Lightroom, asking nothing
// (the steps are in audit-check.ts and write-status-check.ts). Run from the repo root with Lightroom open, the plugin of this build loaded and Claude Desktop quit (this
// takes the engine's instance lock). --build <commit> is required. Two ways:
//   with nothing more: a catalog that `npm run catalog:throwaway` marked (or --i-know); it imports one raw and three JPEGs
//   it draws from a folder of its own under %TEMP%\LrC-AVG\audit-check\, runs the steps, then removes every photo and
//   virtual copy of this run from the catalog and deletes the folder.
//   --fixes: the same photos, but the steps of fix-steps.ts (issues #327 to #335) in place of the audit's;
//   --fixes-rest: those without the black and white and bokeh steps, which take most of its time.
//   --brackets-presets: copies of ten of Jim's own photos instead, and the steps of brackets-presets-steps.ts (issues #336,
//   #330); it asks for one Lightroom restart when Lightroom does not list a new metadata preset by itself, and deletes the
//   two preset files it made.
//   --marks: three photos it draws instead, and the steps of marks-steps.ts (issue #404) and undo-marks-steps.ts (issues #418, #419).
//   --read-only: any catalog, the audit and five keyword listings (issue #325) only. It sends only commands that read, and keeps counts and times, no photo's name.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { WriteJournal } from "../log/index.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { readOnly, runSteps, type Photos } from "./audit-check.js";
import { BRACKET_FILES, runBracketsPresets } from "./brackets-presets-steps.js";
import { requireBuild } from "./develop-panels-probe.js";
import { keywordReads, runFixSteps } from "./fix-steps.js";
import { call, verdict, type StepLog } from "./library-check.js";
import { runUndoSteps } from "./undo-marks-steps.js";
import { MARK_PHOTOS, drawMarkPhotos, runMarksSteps } from "./marks-steps.js";
import { ask } from "./mask-carry-probe.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";
import { runStatusSteps } from "./write-status-check.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const run = stamp.slice(5, 19);
const BASE = path.join(os.tmpdir(), "LrC-AVG", "audit-check");
const OUT_DIR = path.join(BASE, `run-${stamp}`);
const PHOTOS_DIR = path.join(BASE, `photos-${stamp}`);
const SOURCE = path.join(process.cwd(), "fixtures", "20260906-_OZ80005.NEF");
const LOST = path.join(PHOTOS_DIR, "a", `AVG${run}-lost.JPG`);

/** The check's photos: `uuids` grows as they are made, so the put-back knows them if this stops half way. */
async function makePhotos(tools: Tools, uuids: string[]): Promise<Photos> {
  if (!existsSync(SOURCE)) throw new Error("run this from D:\\Developer\\LrC_Autonomous_Gateway, which has the fixtures folder. Nothing was written.");
  const [a, b, name] = [path.join(PHOTOS_DIR, "a"), path.join(PHOTOS_DIR, "b"), `AVG${run}-same.JPG`];
  for (const dir of [a, b]) mkdirSync(dir, { recursive: true });
  const jpeg = (background: string): Promise<Buffer> => sharp({ create: { width: 900, height: 600, channels: 3, background } }).jpeg().toBuffer();
  copyFileSync(SOURCE, path.join(a, `AVG${run}-one.NEF`));
  writeFileSync(path.join(a, name), await jpeg("#a05030"));
  writeFileSync(path.join(b, name), await jpeg("#3050a0"));
  writeFileSync(LOST, await jpeg("#50a030"));
  const imported: Array<{ uuid: string; path: string }> = [];
  for (const source of [a, b]) {
    const j = await call(tools, "lr_import_photos", { source });
    const got = (j["imported"] as typeof imported | undefined) ?? [];
    uuids.push(...got.map((p) => p.uuid));
    if (got.length !== (source === a ? 3 : 1)) throw new Error(`the import did not bring every photo in: ${JSON.stringify(j)}`);
    imported.push(...got);
  }
  const at = (file: string): string => imported.find((p) => path.resolve(p.path).toLowerCase() === file.toLowerCase())?.uuid ?? "";
  return { one: at(path.join(a, `AVG${run}-one.NEF`)), sameA: at(path.join(a, name)), sameB: at(path.join(b, name)), lost: at(LOST) };
}

/** Copies of Jim's photos, each file name kept after the check's own start, imported; his files are only read. */
async function copyPhotos(tools: Tools, uuids: string[]): Promise<(end: string) => string> {
  const lost = BRACKET_FILES.filter((f) => !existsSync(f));
  if (lost.length > 0) throw new Error(`These photos are not there: ${lost.join(", ")}. Nothing was written.`);
  mkdirSync(PHOTOS_DIR, { recursive: true });
  for (const f of BRACKET_FILES) copyFileSync(f, path.join(PHOTOS_DIR, `AVG${run}-${path.basename(f)}`));
  return importAll(tools, uuids, BRACKET_FILES.length);
}

/** The three photos of the marks steps, drawn and imported. */
async function markPhotos(tools: Tools, uuids: string[]): Promise<(end: string) => string> {
  mkdirSync(PHOTOS_DIR, { recursive: true });
  await drawMarkPhotos(PHOTOS_DIR, `AVG${run}-`);
  return importAll(tools, uuids, MARK_PHOTOS.length);
}

/** Imports PHOTOS_DIR; answers a photo's uuid by the end of its file name. */
async function importAll(tools: Tools, uuids: string[], count: number): Promise<(end: string) => string> {
  const j = await call(tools, "lr_import_photos", { source: PHOTOS_DIR });
  const got = (j["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
  uuids.push(...got.map((p) => p.uuid));
  if (got.length !== count) throw new Error(`the import did not bring every photo in: ${JSON.stringify(j)}`);
  return (end) => got.find((p) => p.path.endsWith(end))?.uuid ?? "";
}

/** Drops the bridge `ms` after the nth command called `name` is sent, once, and connects again: a lost connection made to order. */
function cutter(client: BridgeClient): (name: string, nth: number, ms: number) => void {
  return (name, nth, ms) => {
    const observe = client.observe;
    let seen = 0;
    client.observe = (id, sent, payload) => {
      if (sent === name && ++seen === nth) {
        client.observe = observe;
        setTimeout(() => { client.stop(); client.start(); }, ms);
      }
      return observe?.(id, sent, payload);
    };
  };
}

/** This run's photos and their virtual copies out of the catalog, then their folder deleted; the files stay while a photo may still need them. */
async function putBack(tools: Tools, uuids: string[]): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: `AVG${run}`, limit: 100 });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const all = [...new Set([...uuids, ...(found["photos"] as Array<{ uuid: string }>).map((p) => p.uuid)])];
  const answer = all.length > 0 ? await call(tools, "lr_remove_photos", { uuids: all, confirm: true }) : null;
  if (answer && answer["status"] !== "removed") return { ok: false, answer };
  rmSync(PHOTOS_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(PHOTOS_DIR), answer };
}

/** Refuses a plugin that was loaded before this build's files were there: its version number is the same (run 1, FIXES-2026-12.md). */
async function needPlugin(client: BridgeClient): Promise<void> {
  // Refused by this build's plugin before it writes: the folder is not one of metadata presets.
  const code = await client.request("create_metadata_preset", { dir: "none", file: "none", name: "none", text: "" }).then(() => "", (err: unknown) => String((err as { code?: unknown }).code));
  if (code === "unknown_command") throw new Error("Lightroom still runs the older plugin. Quit Lightroom, start it again, then run this again. Nothing was written.");
}

/** As needPlugin, for the newest marks command: this build's plugin refuses a field it does not know, before it writes. */
async function needMarks(client: BridgeClient): Promise<void> {
  const code = await client.request("mark_unmarked", { photo_uuid: "none", field: "none" as "rating", value: 0 }).then(() => "", (err: unknown) => String((err as { code?: unknown }).code));
  if (code !== "bad_request") throw new Error("Lightroom still runs the older plugin. Quit Lightroom, start it again, then run this again. Nothing was written.");
}

async function marksRun(client: BridgeClient, c: StepLog, uuids: string[]): Promise<void> {
  const photo = await markPhotos(c.tools, uuids);
  const race = async (uuid: string): Promise<void> => {
    await Promise.all([client.request("fill_mark", { photo_uuid: uuid, field: "rating", value: 2 }), client.request("set_rating", { photo_uuid: uuid, rating: 5 })]);
  };
  const check = { ...c, photos: { marked: photo("marked.JPG"), fresh: photo("fresh.JPG"), custom: photo("custom.JPG") }, race };
  await runMarksSteps(check);
  const asUser = async (uuid: string, rating: number): Promise<void> => void (await client.request("set_rating", { photo_uuid: uuid, rating }));
  const elsewhere = (uuid: string): Promise<string> =>
    client.request("undo_marks", { photo_uuid: uuid, catalog: "C:\\AVG no such folder\\other.lrcat", marks: [{ field: "rating", left: 4, to: 0 }] }).then(() => "written", (err: unknown) => String((err as { code?: unknown }).code));
  await runUndoSteps({ ...check, asUser, elsewhere });
}

async function main(say: (l: string) => void): Promise<number> {
  const argv = process.argv.slice(2);
  const reads = argv.includes("--read-only");
  const rest = argv.includes("--fixes-rest");
  const fixes = rest || argv.includes("--fixes");
  const brackets = argv.includes("--brackets-presets");
  const marks = argv.includes("--marks");
  const title = marks ? "Marks check" : brackets ? "Brackets and presets check" : fixes ? "Fixes check" : "Audit check";
  const build = requireBuild(argv);
  say(`${title}${reads ? ", reading only" : ""}, build ${build.slice(0, 7)}`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-audit-check-")), engineVersion: ENGINE_VERSION, ensureBridge: (waitMs) => gate.ready(waitMs), hud: false, journal: new WriteJournal(path.join(OUT_DIR, "writes.jsonl")) });
  mkdirSync(OUT_DIR, { recursive: true });
  const c: StepLog = { tools, say, steps: [] };
  const r: Record<string, unknown> = { check: marks ? "marks-check" : brackets ? "brackets-presets-check" : fixes ? "fixes-check" : "audit-check", read_only: reads, build, started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  const uuids: string[] = [];
  const answers: string[] = [];
  let back = { ok: reads, answer: null as unknown };
  let writes = false;
  try {
    await gate.ready();
    Object.assign(r, { plugin_version: client.hello()?.plugin_version, lrc_version: client.hello()?.lrc_version });
    if (reads) {
      await keywordReads(c);
      await readOnly(c);
    }
    else {
      requireThrowaway(client);
      // Asked before anything is written: an older plugin does not know the command.
      await client.request("audit_photos", { offset: 0, limit: 1, seconds: 1, reads: [] });
      if (fixes || brackets) await needPlugin(client);
      if (marks) await needMarks(client);
      writes = true;
      say(`Importing ${marks ? "three" : brackets ? "ten" : "four"} photos: do not click in Lightroom until this window ${brackets ? "asks you something, or " : ""}says WORKED or FAILED.`);
      const photos = brackets || marks ? null : await makePhotos(tools, uuids);
      if (marks) await marksRun(client, c, uuids);
      else if (!photos) {
        const photo = await copyPhotos(tools, uuids);
        await runBracketsPresets({ ...c, photo, uuids: [...uuids], run, ask, answers, reconnect: () => gate.ready(120_000) });
      } else if (fixes) {
        const render = async (photoUuid: string, label: string, fast = false): Promise<Buffer> => {
          const { jpeg } = await previews.render({ photoUuid, longEdge: 1024, quality: 90, fast });
          writeFileSync(path.join(OUT_DIR, `${label}.jpg`), jpeg);
          return jpeg;
        };
        await runFixSteps({ ...c, photos, outDir: OUT_DIR, folder: path.join(PHOTOS_DIR, "a"), run, render }, rest);
      } else {
        await runSteps({ ...c, photos, hide: () => rmSync(LOST) });
        await runStatusSteps({ ...c, photos, cut: cutter(client) });
      }
    }
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the check's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(tools, uuids).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    }
    await gate.release();
  }
  const v = verdict(c.steps, answers, back.ok || !writes);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps: c.steps, put_back: writes ? back : "nothing was written", lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT_DIR, "audit_check.json");
  writeFileSync(file, redactHome(JSON.stringify(r, null, 2), os.homedir()) + "\n");
  say("");
  for (const line of v.lines) say(`  ${line}`);
  say("");
  say(`${title}: ${worked ? "WORKED" : "FAILED"}`);
  say(writes ? `put back: ${back.ok ? "YES" : "NO"}` : "put back: YES (nothing was written)");
  if (writes && !back.ok) say(`  Photos whose names start with AVG${run} may still be in the catalog: select them in the Library grid, Photo > Remove Photos..., Remove from Lightroom.`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  say('Nothing to copy. Tell Claude Code "done".');
  return worked ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err)); // a wrong build: nothing was sent
    process.exitCode = 1;
  },
);
