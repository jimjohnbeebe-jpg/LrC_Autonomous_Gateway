// `npm run view:probe -- --build <commit>` (GitHub issue #324): does a batch of Develop writes leave Lightroom where the
// user had it? Run from the repo root with Lightroom open on a catalog `npm run catalog:throwaway` marked (or --i-know),
// the plugin of this build loaded and Claude Desktop quit. It imports a copy of a fixtures raw and a JPEG it draws, gives
// the raw a Sky mask, makes three virtual copies of it, and a collection that holds only the JPEG and the raw, so that the
// copies are outside the source shown, as in the issue. Jim opens that collection and selects the JPEG; one
// lr_set_develop_settings call then writes to the three copies. Expected results are printed before each step. It removes
// its photos and the collection. Report: docs\\reports\\phase11\\VIEW-324.md.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { requireBuild } from "./develop-panels-probe.js";
import { call, step, verdict, type Json, type StepLog } from "./library-check.js";
import { ask } from "./mask-carry-probe.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";
import { selectionWas, viewLines } from "./view-probe.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const run = stamp.slice(5, 19);
const TEMP = path.join(os.tmpdir(), "LrC-AVG");
const OUT_DIR = path.join(TEMP, "view-probe", `run-${stamp}`);
const PHOTOS_DIR = path.join(TEMP, "view-probe", `photos-${stamp}`);
const BRIDGE_LOG = path.join(TEMP, "bridge.log");
const SOURCE = path.join(process.cwd(), "fixtures", "20260906-_OZ80005.NEF");
const COLLECTION = `AVG view probe ${run}`;
const JPEG = `AVG${run}-stay.JPG`;

type Probe = StepLog & { client: BridgeClient; answers: string[]; collection: number | null };
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const log = (): string => (existsSync(BRIDGE_LOG) ? readFileSync(BRIDGE_LOG, "utf8") : "");
const must = (ok: boolean, what: string, j: Json): void => {
  if (!ok) throw new Error(`${what}: ${JSON.stringify(j).slice(0, 600)}`);
};

async function prepare(c: Probe): Promise<{ jpeg: string; copies: string[] }> {
  if (!existsSync(SOURCE)) throw new Error("run this from D:\\Developer\\LrC_Autonomous_Gateway, which has the fixtures folder. Nothing was written.");
  mkdirSync(PHOTOS_DIR, { recursive: true });
  copyFileSync(SOURCE, path.join(PHOTOS_DIR, `AVG${run}-edit.NEF`));
  writeFileSync(path.join(PHOTOS_DIR, JPEG), await sharp({ create: { width: 900, height: 600, channels: 3, background: "#a05030" } }).jpeg().toBuffer());
  const imported = await call(c.tools, "lr_import_photos", { source: PHOTOS_DIR });
  const at = (end: string): string => String(rows(imported, "imported").find((p) => String(p["path"]).endsWith(end))?.["uuid"] ?? "");
  const [raw, jpeg] = [at("-edit.NEF"), at("-stay.JPG")];
  must(raw !== "" && jpeg !== "", "the import did not bring both photos in", imported);
  c.say("A Sky mask on the raw; Lightroom may need a minute.");
  const mask = await call(c.tools, "lr_create_mask_batch", { uuids: [raw], kind: "sky", sliders: { "local.exposure": -0.5 } });
  must(rows(mask, "photos")[0]?.["status"] === "created", "no Sky mask was made", mask);
  const made = await call(c.tools, "lr_create_collection", { name: COLLECTION });
  const id = (made["collection"] as Json | undefined)?.["id"] ?? made["collection_id"] ?? made["id"];
  must(typeof id === "number", "the collection was not made", made);
  c.collection = id as number;
  await call(c.tools, "lr_add_to_collection", { collection_id: c.collection, uuids: [raw, jpeg] });
  const copies: string[] = [];
  for (const n of [1, 2, 3]) {
    const j = await call(c.tools, "lr_create_virtual_copies", { uuids: [raw], copy_name: `AVG view probe ${n}` });
    const uuid = rows(j, "photos")[0]?.["copy_uuid"];
    must(typeof uuid === "string", "a virtual copy was not made", j);
    copies.push(uuid as string);
  }
  return { jpeg, copies };
}

/** The JPEG's settings and last edit, to see that nothing touched it. */
const untouched = async (c: Probe, uuid: string): Promise<string> => {
  const p = rows(await call(c.tools, "lr_get_metadata", { uuids: [uuid], raw: true }), "photos")[0] ?? {};
  return JSON.stringify([p["last_edit_time"], (p["develop"] as Json | undefined)?.["sdk"]]);
};

async function batch(c: Probe, jpeg: string, copies: string[]): Promise<void> {
  for (let tries = 1; ; tries++) {
    const answer = (await ask(`In Lightroom's Library module, click the collection "${COLLECTION}" (Collections panel, left), press G, and click the photo ${JPEG} (plain brown). Is it selected?`));
    const sel = await c.client.request("get_selection", { max: 2 }).catch(() => ({ count: 0, photos: [] }));
    if (answer === "y" && selectionWas(sel, jpeg)) break;
    if (tries === 3) throw new Error(`${JPEG} was not the one photo selected, so the batch was not run`);
    c.say("Lightroom says that is not the one photo selected. Try again.");
  }
  const before = await untouched(c, jpeg);
  const from = log().length;
  c.say("Do not click in Lightroom until the next question.");
  c.say("Expected: three photos set; selection_restored true; the brown photo selected and unchanged; no \"did not hold\" line in bridge.log.");
  await step(c, "one lr_set_develop_settings call on the three copies", async () => {
    const start = performance.now();
    let left = copies;
    const answers: Json[] = [];
    while (left.length > 0 && answers.length < 3) {
      const j = await call(c.tools, "lr_set_develop_settings", { uuids: left, settings: { Exposure2012: 0.5 } });
      answers.push(j);
      left = (j["not_yet"] as string[] | undefined) ?? [];
    }
    const total_ms = Math.round(performance.now() - start);
    const photos = answers.flatMap((j) => rows(j, "photos"));
    const now = await c.client.request("get_selection", { max: 2 });
    const seen = viewLines(log().slice(from));
    return {
      checks: {
        "all three set": photos.length === 3 && photos.every((p) => p["status"] === "set"),
        "selection_restored true": answers.every((j) => j["selection_restored"] === true),
        "the brown photo is selected": selectionWas(now, jpeg),
        "the brown photo was not edited": (await untouched(c, jpeg)) === before,
        'no "did not hold" in bridge.log': seen.did_not_hold.length === 0,
      },
      detail: { total_ms, calls: answers.length, per_photo_ms: photos.map((p) => p["ms"]), selected: now, log: seen, answers },
    };
  });
  const d = (c.steps.at(-1)?.detail as { seen?: { total_ms?: number; per_photo_ms?: unknown; log?: { stalls_ms: number[] } } }).seen;
  c.say(`  ${((d?.total_ms ?? 0) / 1000).toFixed(1)} s in all (issue #324: 47 to 53 s a photo); per photo ${JSON.stringify(d?.per_photo_ms)} ms; stalls ${JSON.stringify(d?.log?.stalls_ms)} ms`);
  c.answers.push(await ask(`Does Lightroom show the Library grid of the collection "${COLLECTION}", with only the brown photo selected?`));
}

async function putBack(c: Probe): Promise<{ ok: boolean; answer: unknown }> {
  const collection = c.collection === null ? null : await call(c.tools, "lr_delete_collection", { collection_id: c.collection, confirm: true });
  const found = await call(c.tools, "lr_search_photos", { filename: `AVG${run}`, limit: 100 });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const uuids = rows(found, "photos").map((p) => p["uuid"]);
  const answer = uuids.length > 0 ? await call(c.tools, "lr_remove_photos", { uuids, confirm: true }) : null;
  if (answer && answer["status"] !== "removed") return { ok: false, answer };
  rmSync(PHOTOS_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(PHOTOS_DIR) && collection?.["code"] === undefined, answer: { collection, answer } };
}

async function main(say: (l: string) => void): Promise<number> {
  const build = requireBuild(process.argv.slice(2));
  say(`View probe, build ${build.slice(0, 7)}`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-view-probe-")), engineVersion: ENGINE_VERSION, ensureBridge: (waitMs) => gate.ready(waitMs), hud: false });
  mkdirSync(OUT_DIR, { recursive: true });
  const c: Probe = { tools, client, say, steps: [], answers: [], collection: null };
  const r: Record<string, unknown> = { check: "view-probe", build, started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  let writes = false;
  let back = { ok: true, answer: null as unknown };
  try {
    await gate.ready();
    Object.assign(r, { plugin_version: client.hello()?.plugin_version, lrc_version: client.hello()?.lrc_version });
    requireThrowaway(client);
    // Asked before anything is written: an older plugin does not know the command.
    await client.request("hold_view", { hold_id: "probe" });
    await client.request("release_view", { hold_id: "probe" });
    writes = true;
    say("Making the photos: do not click in Lightroom until a question comes.");
    const { jpeg, copies } = await prepare(c);
    await batch(c, jpeg, copies);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the probe's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(c).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    }
    await gate.release();
  }
  const v = verdict(c.steps, c.answers, back.ok);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps: c.steps, answers: c.answers, put_back: back, lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT_DIR, "view_probe.json");
  writeFileSync(file, redactHome(JSON.stringify(r, null, 2), os.homedir()) + "\n");
  say("");
  for (const line of v.lines) say(`  ${line}`);
  say(`View probe: ${worked ? "WORKED" : "FAILED"}`);
  say(`put back: ${back.ok ? "YES" : "NO"}`);
  if (!back.ok) say(`  Photos whose names start with AVG${run}, or the collection "${COLLECTION}", may still be in the catalog.`);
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
