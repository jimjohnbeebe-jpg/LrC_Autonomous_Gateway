// `npm run source:probe -- --build <commit> [--saved]` (GitHub issue #326): does `active_sources` name what is open in Lightroom?
// Run from the repo root with Lightroom open on a catalog `npm run catalog:throwaway` marked (or --i-know), the plugin of
// this build loaded and Claude Desktop quit. It imports one JPEG it draws, makes a collection set with a
// collection (that photo in it) and a smart collection, then asks Jim to click one source after another; what the tool says is compared with what was
// asked for, which is printed. --saved: instead of those nine, a saved web collection, which Jim makes
// since the SDK has no call for it that we know [unverified], and the published one of the run of 2026-12-26. A step is
// YES when the tool names the one open, or says that it cannot; then whether a set that holds the web one is deleted.
// It removes its photo and its collections; the Hard Drive publish service stays. Report: docs\reports\phase11\SOURCE-326.md.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { requireBuild } from "./develop-panels-probe.js";
import { call, step, verdict, type Json, type StepLog } from "./library-check.js";
import { ask } from "./mask-carry-probe.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { saysWhichOrThatItCannot, type Source } from "./source-probe.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT_DIR = path.join(os.tmpdir(), "LrC-AVG", "source-probe", `run-${stamp}`);
const PHOTOS_DIR = path.join(os.tmpdir(), "LrC-AVG", "source-probe", `photos-${stamp}`);
const SET = `AVG source probe ${stamp.slice(5, 19)}`;
const JPEG = `AVGsource${stamp.slice(5, 19)}`;
const SAVED = process.argv.includes("--saved");

const sourcesOf = (j: Json): Source[] => (Array.isArray(j["active_sources"]) ? (j["active_sources"] as Source[]) : []);

async function click(c: StepLog, what: string, kinds: string[], more: (sources: Source[], j: Json) => Promise<Record<string, boolean>> | Record<string, boolean> = () => ({})): Promise<void> {
  const answer = await ask(`In Lightroom's Library module, ${what}. Is it open?`);
  await step(c, `${what}: expected ${kinds.join(" and ")}`, async () => {
    const j = await call(c.tools, "lr_get_catalog_info", {});
    const sources = sourcesOf(j);
    return {
      checks: { "Jim opened it": answer === "y", "the kind": sources.map((s) => s.kind).sort().join() === [...kinds].sort().join(), ...(await more(sources, j)) },
      detail: { active_sources: j["active_sources"], note: j["active_sources_note"], selected_count: j["selected_count"], error: j["code"] },
    };
  });
}

async function probe(c: StepLog): Promise<void> {
  mkdirSync(PHOTOS_DIR, { recursive: true });
  writeFileSync(path.join(PHOTOS_DIR, `${JPEG}.JPG`), await sharp({ create: { width: 900, height: 600, channels: 3, background: "#305080" } }).jpeg().toBuffer());
  const imported = await call(c.tools, "lr_import_photos", { source: PHOTOS_DIR });
  const uuid = (imported["imported"] as Json[] | undefined)?.[0]?.["uuid"];
  if (typeof uuid !== "string") throw new Error(`the photo was not imported: ${JSON.stringify(imported).slice(0, 600)}`);
  const made = await call(c.tools, "lr_create_collection", { name: "Plain", set: SET });
  const smart = await call(c.tools, "lr_create_smart_collection", { name: "Smart", set: SET, rating: 5 });
  if (typeof made["id"] !== "number" || typeof smart["id"] !== "number") throw new Error(`the collections were not made: ${JSON.stringify([made, smart]).slice(0, 600)}`);
  const added = await call(c.tools, "lr_add_to_collection", { collection_id: made["id"], uuids: [uuid] });
  if (added["code"] !== undefined) throw new Error(`the photo was not added: ${JSON.stringify(added).slice(0, 300)}`);

  if (SAVED) return savedOnes(c);
  const plain = async (s: Source[]): Promise<Record<string, boolean>> => {
    const found = await call(c.tools, "lr_search_photos", { collection_id: s[0]?.id });
    return {
      "its id, name and set": s[0]?.id === made["id"] && s[0]?.name === "Plain" && s[0]?.set === SET,
      "the search with its id finds its photo": found["count"] === 1 && (found["photos"] as Json[])[0]?.["uuid"] === uuid,
    };
  };
  await click(c, `open the set "${SET}" in the Collections panel and click the collection "Plain" in it`, ["collection"], plain);
  await click(c, 'stay in "Plain" and press Ctrl+D, so that no photo is selected', ["collection"], async (s, j) => ({ ...(await plain(s)), "no photo selected": j["selected_count"] === 0 }));
  await click(c, 'click the smart collection "Smart" beside it', ["smart_collection"], (s) => ({ "its id": s[0]?.id === smart["id"] }));
  await click(c, 'click the smart collection "Smart", then hold Ctrl and click "Plain" in the same set, so that both are marked', ["collection", "smart_collection"]);
  await click(c, `click the set "${SET}" itself`, ["collection_set"], (s) => ({ "its name": s[0]?.name === SET }));
  await click(c, "click any one folder in the Folders panel", ["folder"], async (s) => ({ "the search takes its path": (await call(c.tools, "lr_search_photos", { folder: s[0]?.path, limit: 1 }))["code"] === undefined }));
  await click(c, "click All Photographs in the Catalog panel", ["all_photographs"]);
  await click(c, "click Quick Collection in the Catalog panel", ["quick_collection"]);
  await click(c, "click Previous Import in the Catalog panel", ["previous_import"]);
}

/** One collection made by hand: what the tool says of it when it is open, and whether it is found by its name. */
async function byHand(c: StepLog, how: string, name: string): Promise<void> {
  const answer = await ask(`${how}. Is "${name}" open in the Library module?`);
  await step(c, `"${name}": expected its name, or that it cannot be read`, async () => {
    const j = await call(c.tools, "lr_get_catalog_info", {});
    const sources = sourcesOf(j);
    const id = sources[0]?.id;
    const byId = id === undefined ? null : await call(c.tools, "lr_search_photos", { collection_id: id, limit: 5 });
    return {
      checks: { "Jim opened it": answer === "y", "named, or said to be unreadable": saysWhichOrThatItCannot(sources, name), "a search takes its id": id === undefined || byId?.["code"] === undefined },
      detail: {
        active_sources: j["active_sources"], note: j["active_sources_note"], selected_count: j["selected_count"], error: j["code"],
        by_name: await call(c.tools, "lr_list_collections", { collection: name }),
        by_id: byId,
      },
    };
  });
}

async function savedOnes(c: StepLog): Promise<void> {
  if ((await ask(`In Lightroom's Library module, open the set "${SET}" in the Collections panel and click the collection "Plain" in it. Is it open?`)) !== "y") throw new Error('"Plain" was not opened');
  await byHand(c, `Open the Web module. Click the + of the Collections panel, then Create Web Gallery. Name it "Web", put it inside the set "${SET}", leave the rest as it is, and click Create. Go back to the Library module and click "Web" in the Collections panel`, "Web");
  await byHand(c, 'Click "AVG published" under Hard Drive in the Publish Services panel on the left of the Library module', "AVG published");
  await step(c, "the set with \"Web\" in it: expected, not deleted without delete_contents, and refused with it", async () => {
    const without = await call(c.tools, "lr_delete_collection", { collection_set: SET, confirm: true });
    const withIt = await call(c.tools, "lr_delete_collection", { collection_set: SET, delete_contents: true, confirm: true });
    return { checks: { "not without delete_contents": without["deleted"] !== true, "refused with it": withIt["code"] === "UNSEEN_COLLECTIONS" }, detail: { without, withIt } };
  });
}

/** Whether the collections, the photo and its file are gone. */
async function putBack(tools: Tools): Promise<{ ok: boolean; answer: unknown }> {
  const remove = (): Promise<Json> => call(tools, "lr_delete_collection", { collection_set: SET, delete_contents: true, confirm: true });
  let gone = await remove();
  if (gone["code"] === "UNSEEN_COLLECTIONS") {
    await ask(`In Lightroom's Collections panel, right-click the set "${SET}" and delete it. Is it gone?`);
    gone = await remove();
  }
  const found = await call(tools, "lr_search_photos", { filename: JPEG });
  const uuids = ((found["photos"] as Json[] | undefined) ?? []).map((p) => p["uuid"]);
  const removed = uuids.length > 0 ? await call(tools, "lr_remove_photos", { uuids, confirm: true }) : null;
  const ok = (gone["code"] === undefined || gone["code"] === "UNKNOWN_SET") && Array.isArray(found["photos"]) && (removed === null || removed["status"] === "removed");
  if (ok) rmSync(PHOTOS_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: ok && !existsSync(PHOTOS_DIR), answer: { gone, found: found["count"], removed } };
}

async function main(say: (l: string) => void): Promise<number> {
  const build = requireBuild(process.argv.slice(2));
  say(`Source probe, build ${build.slice(0, 7)}: ${SAVED ? "one collection to make, two to open" : "nine clicks"} in Lightroom, one after another.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-source-probe-")), engineVersion: ENGINE_VERSION, ensureBridge: (waitMs) => gate.ready(waitMs), hud: false });
  mkdirSync(OUT_DIR, { recursive: true });
  const c: StepLog = { tools, say, steps: [] };
  const r: Record<string, unknown> = { check: "source-probe", build, started: stamp, engine_version: ENGINE_VERSION };
  let [writes, back] = [false, true];
  try {
    await gate.ready();
    Object.assign(r, { plugin_version: client.hello()?.plugin_version, lrc_version: client.hello()?.lrc_version });
    requireThrowaway(client);
    await client.request("get_active_sources", {}); // before anything is written: an older plugin does not know it
    writes = true;
    await probe(c);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the probe's photo and collections. If Lightroom asks whether to remove the photo, click Remove.");
      const done = await putBack(tools).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
      r["put_back"] = done;
      back = done.ok;
    }
    await gate.release();
  }
  const v = verdict(c.steps, [], back);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps: c.steps, lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT_DIR, "source_probe.json");
  writeFileSync(file, redactHome(JSON.stringify(r, null, 2), os.homedir()) + "\n");
  say("");
  for (const line of v.lines) say(`  ${line}`);
  say(`Source probe: ${worked ? "WORKED" : "FAILED"}`);
  say(`put back: ${back ? "YES" : `NO: the collection set "${SET}" or the photo ${JPEG}.JPG may still be in the catalog`}`);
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
