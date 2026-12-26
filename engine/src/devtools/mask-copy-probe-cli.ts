// `npm run mask-copy:probe -- --build <commit>` (GitHub issue #324, suggested fix 7): does a virtual copy of a photo with
// an AI mask render as the photo itself (mask-copy-probe.ts)? Run from the repo root with Lightroom open on a catalog
// `npm run catalog:throwaway` marked (or --i-know), the plugin of this build loaded and Claude Desktop quit. It asks
// nothing. It imports copies of two fixtures raws, gives one a Sky mask and the other a Subject mask (Natural Ground when
// Lightroom finds no subject), calls lr_compare_edits on each, and removes them with their virtual copies, those an
// earlier run left included. The renders are kept beside the results.
// Report: docs\reports\phase11\MASK-COPY-324.md.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { COMPARE_LONG_EDGE } from "../mcp/tools-compare-edits.js";
import { PREVIEW_QUALITY } from "../mcp/tools-shared.js";
import { loadDefaultParamMap, readTable, type ParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { requireBuild } from "./develop-panels-probe.js";
import { call, type Json } from "./library-check.js";
import { VERSIONS, answerOf, compareWrong, measure, type Lab, type Measured } from "./mask-copy-probe.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const PREFIX = `AVGmask${stamp.slice(5, 19)}`;
const ROOT = path.join(os.tmpdir(), "LrC-AVG", "mask-copy-probe");
const [OUT_DIR, PHOTOS_DIR] = [path.join(ROOT, `run-${stamp}`), path.join(ROOT, `photos-${stamp}`)];
/** The names every run gives its photos (PREFIX). */
const OURS = /^AVGmask\d\d-\d\dT\d\d-\d\d-\d\d-(sky|subject)\.NEF$/;
/** The hills under a sky, and the rocks: dark, so their mask makes them brighter. */
const PHOTOS = [
  { label: "sky", raw: "20260906-_OZ80005.NEF", kinds: ["sky"], exposure: -1.5 },
  { label: "subject", raw: "20260907-_OZ80093.NEF", kinds: ["subject", "landscape_natural_ground"], exposure: 1.5 },
] as const;
const fixture = (raw: string): string => path.join(process.cwd(), "fixtures", raw);
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const refused = (what: string, j: Json): Error => new Error(`${what}: ${JSON.stringify(j).slice(0, 600)}`);

type Rig = { client: BridgeClient; tools: Tools; previews: PreviewService; map: ParamMap; say: (l: string) => void };

/** Lightroom for mask-copy-probe.ts: copies, writes and renders as lr_compare_edits makes them (tools-compare-edits.ts). */
function lab({ client, tools, previews, map, say }: Rig, photo: (typeof PHOTOS)[number]): Lab {
  const settingsOf = async (uuid: string) => (await client.request("get_settings", { photo_uuid: uuid })).settings;
  return {
    render: async (uuid, name) => {
      say(`  ${name}`);
      const { jpeg } = await previews.render({ longEdge: COMPARE_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
      writeFileSync(path.join(OUT_DIR, `${name}.jpg`), jpeg);
      return jpeg;
    },
    apply: async (uuid, settings) => {
      const view = map.fromSdk(await settingsOf(uuid));
      const sdk = map.toSdk(settings, { processVersion: view.process_version, pipeline: view.pipeline });
      const r = await client.request("apply_settings", { photo_uuid: uuid, settings: sdk, history_name: "AVG mask copy probe" }, { timeoutMs: WRITE_TIMEOUT_MS });
      if (map.verifyReadback(sdk, r.read_back).length > 0) throw new Error(`Lightroom did not take ${JSON.stringify(settings)}`);
    },
    addMask: async (uuid) => {
      let j: Json = {};
      for (const kind of photo.kinds) {
        j = await call(tools, "lr_create_mask_batch", { uuids: [uuid], kind, sliders: { "local.exposure": photo.exposure } });
        const status = rows(j, "photos")[0]?.["status"];
        if (status === "created") return kind;
        if (status !== "nothing_found") break;
      }
      throw refused("no mask was made", j);
    },
    copy: async (uuid, n) => {
      const copy_name = `${PREFIX} ${n}`;
      const { copy, status } = await client.request("copy_photo", { photo_uuid: uuid, copy_name }, { timeoutMs: WRITE_TIMEOUT_MS });
      if (status !== "copied" || copy?.uuid === undefined || copy.uuid === uuid) throw new Error(`no virtual copy was made (${status})`);
      return copy.uuid;
    },
    mask: async (uuid) => readTable(await settingsOf(uuid)),
  };
}

type Compared = { photo: string; wrong: string[]; answer: Json };

/** The product's own tool on the photo, as the last word. */
async function compare({ client, tools, map, say }: Rig, uuid: string, photo: string): Promise<Compared> {
  say("  lr_compare_edits: expected, both versions compared, their copies removed, the photo unchanged");
  const settings = async () => (await client.request("get_settings", { photo_uuid: uuid })).settings;
  const before = await settings();
  const view = map.fromSdk(before);
  // The tool takes Lightroom's own key names (params\sdk-passthrough.ts).
  const variants = VERSIONS.map((v) => ({ label: v.name, settings: map.toSdk(v.settings, { processVersion: view.process_version, pipeline: view.pipeline }) }));
  const answer = await call(tools, "lr_compare_edits", { uuid, variants });
  return { photo, wrong: compareWrong(answer, isDeepStrictEqual(await settings(), before)), answer };
}

async function probe(rig: Rig, all: Measured[], compared: Compared[]): Promise<void> {
  mkdirSync(PHOTOS_DIR, { recursive: true });
  for (const p of PHOTOS) copyFileSync(fixture(p.raw), path.join(PHOTOS_DIR, `${PREFIX}-${p.label}.NEF`));
  const imported = await call(rig.tools, "lr_import_photos", { source: PHOTOS_DIR });
  for (const p of PHOTOS) {
    const uuid = rows(imported, "imported").find((i) => String(i["path"]).endsWith(`-${p.label}.NEF`))?.["uuid"];
    if (typeof uuid !== "string") throw refused("the import did not bring both photos in", imported);
    rig.say(`The photo with a ${p.label} mask: expected, each copy renders as the photo does.`);
    all.push(await measure(lab(rig, p), uuid, p.label));
    compared.push(await compare(rig, uuid, p.label));
  }
}

/** Whether this probe's photos, their copies and their files are gone, those an earlier run left included. */
async function putBack(tools: Tools): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: "AVGmask", limit: 100 });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const ours = rows(found, "photos").filter((p) => OURS.test(String(p["filename"])));
  const uuids = ours.map((p) => p["uuid"]);
  // Only the folders of photos that were in this catalog: another catalog may hold those of another run.
  const folders = new Set([PHOTOS_DIR, ...ours.map((p) => path.dirname(String(p["path"])))].filter((d) => path.dirname(d) === ROOT && path.basename(d).startsWith("photos-")));
  const removed = uuids.length > 0 ? await call(tools, "lr_remove_photos", { uuids, confirm: true }) : null;
  const ok = removed === null || removed["status"] === "removed";
  if (ok) for (const d of folders) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: ok && !existsSync(PHOTOS_DIR), answer: removed };
}

const MEANING = {
  SAME: "copies render as the photo does",
  DIFFERENT: "a copy does not render as the photo does",
  "NOT MEASURED": "the probe did not get far enough to say",
} as const;

async function main(say: (l: string) => void): Promise<number> {
  const build = requireBuild(process.argv.slice(2));
  if (PHOTOS.some((p) => !existsSync(fixture(p.raw)))) throw new Error("run this from D:\\Developer\\LrC_Autonomous_Gateway, which has the fixtures folder. Nothing was written.");
  say(`Mask copy probe, build ${build.slice(0, 7)}: a few minutes, no questions. Do not click in Lightroom until it is done.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-mask-copy-probe-")), engineVersion: ENGINE_VERSION, ensureBridge: (waitMs) => gate.ready(waitMs), hud: false });
  mkdirSync(OUT_DIR, { recursive: true });
  const r: Record<string, unknown> = { check: "mask-copy-probe", build, started: stamp, engine_version: ENGINE_VERSION };
  const measured: Measured[] = [];
  const compared: Compared[] = [];
  let writes = false;
  let back = { ok: true, answer: null as unknown };
  try {
    await gate.ready();
    Object.assign(r, { plugin_version: client.hello()?.plugin_version, lrc_version: client.hello()?.lrc_version });
    requireThrowaway(client);
    writes = true;
    await probe({ client, tools, previews, map, say }, measured, compared);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Removing the probe's photos. If Lightroom asks whether to remove them, click Remove.");
      back = await putBack(tools).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    }
    await gate.release();
  }
  const answer = answerOf(measured, PHOTOS.length);
  const worked = answer !== "NOT MEASURED" && compared.length === PHOTOS.length && compared.every((c) => c.wrong.length === 0) && r["errors"] === undefined && back.ok;
  Object.assign(r, { measured, compared, put_back: back, answer, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(OUT_DIR, "mask_copy_probe.json");
  writeFileSync(file, redactHome(JSON.stringify(r, null, 2), os.homedir()) + "\n");
  say("");
  for (const m of measured) {
    for (const v of m.valid) say(`  ${m.kind}: not measured, ${v}`);
    for (const c of m.compared) say(`  ${c.same ? "same     " : "DIFFERENT"} ${m.kind}: ${c.what} (mean ${c.diff.mean}, 99.9% within ${c.diff.p999} of 255)`);
  }
  for (const c of compared) say(`  ${c.wrong.length === 0 ? "YES" : "NO "} lr_compare_edits on the photo with a ${c.photo} mask${c.wrong.length > 0 ? `: not ${c.wrong.join("; not ")}` : ""}`);
  say(`Mask copy probe: ${worked ? "WORKED" : "FAILED"}`);
  say(`Answer: ${answer}: ${MEANING[answer]}`);
  say(`put back: ${back.ok ? "YES" : `NO: photos whose names start with AVGmask may still be in the catalog`}`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  say('Nothing to copy. Tell Claude Code "done".');
  return worked ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err)); // a wrong build or folder: nothing was sent
    process.exitCode = 1;
  },
);
