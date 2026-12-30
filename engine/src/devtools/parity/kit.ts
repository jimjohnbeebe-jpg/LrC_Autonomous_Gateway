// What a parity check works with (parity\run.ts): the bridge, the engine's own tools, photos of its own, steps and
// findings. Every check gets a new kit, so what one leaves behind does not reach the next. Photos are copies whose names
// start with AVGparity; the kit removes them, and those of a run that was cut off, before and after a check. Only the
// marked checks catalog is ever written to (catalogRefusal), whatever is passed on the command line.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient, BridgeError } from "../../bridge/index.js";
import { IntentLibrary } from "../../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../../mcp/index.js";
import { SESSION_SILENCE_MS } from "../../mcp/bridge-gate.js";
import { loadDefaultParamMap, type ParamMap } from "../../params/index.js";
import { PreviewService } from "../../preview/index.js";
import { lab } from "../batch-probe-lab.js";
import { catalogRefusal } from "../develop-write-probe.js";
import { call, step, type Json, type Step } from "../library-check.js";
import { ask } from "../mask-carry-probe.js";
import { describeError } from "../phase1-check.js";
import { loadedPluginProblem } from "./build.js";
import { RestartNeeded, Skip, type Kit, type Outcome, type ParityCheck, type Photo } from "./check.js";

export const NAME = "AVGparity";
// "-Edit", "-Edit-2": what Lightroom makes of ours for Photoshop.
const OURS = /^AVGparity-\d{8}T\d{6}-\d+(-Edit(-\d+)?)?\.[a-z0-9]+$/i;
const PHOTOS = "photos-";
/** How often Jim is asked to select more photos; how many are read at a time. */
const MOST_ASKS = 5;
const PAGE = 500;
/** How long Lightroom may take to connect and render after a check it may hang from; a render took 1.1 s after one on 2026-12-28 [reported by the parity lead thread]. */
const ANSWER_MS = 60_000;
const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const stampNow = (): string => new Date().toISOString().replace(/[-:]|\.\d+Z/g, "");

/** Our photos out of the catalog and their files deleted, those of an earlier run included. Throws when some stay. */
export async function removePhotos(tools: Tools, root: string): Promise<number> {
  let removed = 0;
  for (;;) {
    const found = await call(tools, "lr_search_photos", { filename: NAME, limit: 100 });
    if (!Array.isArray(found["photos"])) throw new Error(`the check's photos could not be looked up: ${JSON.stringify(found)}`);
    const ours = rows(found, "photos").filter((p) => OURS.test(String(p["filename"])));
    if (ours.length === 0) break;
    const answer = await call(tools, "lr_remove_photos", { uuids: ours.map((p) => p["uuid"]), confirm: true });
    if (answer["status"] !== "removed") throw new Error(`the check's photos (names starting with ${NAME}) are still in the catalog: ${JSON.stringify(answer).slice(0, 500)}`);
    removed += ours.length;
    for (const dir of new Set(ours.map((p) => path.dirname(String(p["path"]))))) {
      if (path.dirname(dir) === root && path.basename(dir).startsWith(PHOTOS)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
  return removed;
}

/**
 * The photos in `dir` imported, over as many calls as it takes: a call stops after about 30 s, and each JPEG took about 1.25 s
 * on Jim's PC [unverified: reported by the test session of 2026-12-28, whose import of 50 stopped at 25].
 */
export async function importAll(tools: Tools, dir: string, with_: Json = {}): Promise<{ imported: Json[]; last: Json }> {
  const imported: Json[] = [];
  let last = await call(tools, "lr_import_photos", { ...with_, source: dir });
  imported.push(...rows(last, "imported"));
  for (let from = last["resume_after"]; typeof from === "string"; from = last["resume_after"]) {
    last = await call(tools, "lr_import_photos", { ...with_, source: dir, resume_after: from });
    imported.push(...rows(last, "imported"));
    if (last["resume_after"] === from) break; // no further
  }
  return { imported, last };
}

/** Every photo selected in Lightroom; none is an empty list, not an error. */
async function selection(client: BridgeClient): Promise<string[]> {
  const uuids: string[] = [];
  for (let offset = 0, count = 1; offset < count; offset += PAGE) {
    const page = await client.request("get_selection", { max: PAGE, offset }).catch((err: unknown) => {
      if (err instanceof BridgeError && err.code === "no_target_photo") return { count: 0, photos: [] };
      throw err;
    });
    count = page.count;
    uuids.push(...page.photos.flatMap((p) => p.uuid ?? []));
  }
  return uuids;
}

export type Lightroom = { gate: BridgeGate; client: BridgeClient; tools: Tools; map: ParamMap; previews: PreviewService };
export function connect(): Lightroom {
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: () => undefined, silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const previews = new PreviewService(client);
  const own = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-parity-"));
  // Export records too: a check leaves none in Documents.
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: own, exportRecordDir: path.join(own, "records"), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  return { gate, client, tools, map, previews };
}

export type Place = { root: string; out: string; fixtures: string; say: (l: string) => void };

export function makeKit(lr: Omit<Lightroom, "gate">, place: Place): { kit: Kit; steps: Step[]; findings: Json; answers: Json } {
  const { client, tools, map, previews } = lr;
  const { root, out, fixtures, say } = place;
  const [steps, findings, answers]: [Step[], Json, Json] = [[], {}, {}];
  const fixture = (file: string): string => {
    const at = path.isAbsolute(file) ? file : path.join(fixtures, file);
    if (!existsSync(at)) throw new Skip(`${at} is not there`);
    return at;
  };
  const photos = async (files: readonly string[], with_: Json = {}): Promise<Photo[]> => {
    const from = files.map(fixture);
    const stamp = stampNow();
    const dir = path.join(root, `${PHOTOS}${stamp}`);
    mkdirSync(dir, { recursive: true });
    const names = from.map((f, i) => `${NAME}-${stamp}-${i + 1}${path.extname(f)}`);
    from.forEach((f, i) => copyFileSync(f, path.join(dir, names[i] as string)));
    const { imported, last } = await importAll(tools, dir, with_);
    return names.map((filename) => {
      const got = imported.find((p) => path.basename(String(p["path"])) === filename);
      if (typeof got?.["uuid"] !== "string") throw new Error(`the import did not bring ${filename} in: ${JSON.stringify(last).slice(0, 600)}`);
      return { uuid: got["uuid"], filename, path: String(got["path"]) };
    });
  };
  const kit: Kit = {
    client, tools, map, previews, out, fixture, photos,
    lab: lab({ client, previews, map, out, stamp: stampNow(), say }),
    call: (name, args) => call(tools, name, args),
    step: (name, fn) => step({ tools, steps, say: (l) => say(`    ${l}`) }, name, fn),
    finding: (name, value) => {
      findings[name] = value;
      say(`    ${name}: ${JSON.stringify(value).slice(0, 300)}`);
    },
    ask: async (question) => (answers[question] = await ask(question)),
    selected: async (atLeast, what) => {
      for (let i = 0; i < MOST_ASKS; i++) {
        say(`    In Library, select at least ${atLeast} photos: ${what}.`);
        if ((await ask("Are they selected?")) !== "y") throw new Skip(`no ${atLeast} photos were selected: ${what}`);
        const uuids = await selection(client);
        findings["photos selected"] = uuids.length;
        if (uuids.length >= atLeast) return uuids;
        say(`    Lightroom says ${uuids.length} ${uuids.length === 1 ? "photo is" : "photos are"} selected, and this needs at least ${atLeast}.`);
      }
      throw new Error(`fewer than ${atLeast} photos were selected, ${MOST_ASKS} times`);
    },
    say: (l) => say(`    ${l}`),
  };
  return { kit, steps, findings, answers };
}

/** Why nothing may be written to this Lightroom, or null. */
export type Guard = (hello: ReturnType<BridgeClient["hello"]>) => string | null;
/** Only the marked checks catalog, and only with this build's plugin loaded. */
export const guarded: Guard = (hello) => catalogRefusal(hello?.catalog_path) ?? loadedPluginProblem(hello?.process_started_at);

/** One check in its own connection. Stops the run, rather than failing the check, when Lightroom is not there or has another catalog open. */
export async function attempt(run: (kit: Kit) => Promise<void>, place: Place, guard: Guard, open: () => Lightroom = connect): Promise<Outcome> {
  const lr = open();
  const refused = (): string | null => guard(lr.client.hello());
  try {
    try {
      await lr.gate.ready(60_000);
    } catch (err) {
      return { stop: `Lightroom did not connect: ${describeError(err)}` };
    }
    const why = refused();
    if (why) return { stop: why };
    mkdirSync(place.out, { recursive: true });
    await removePhotos(lr.tools, place.root);
    const { kit, steps, findings, answers } = makeKit(lr, place);
    const bad: string[] = [];
    let skipped: string | null = null;
    let restart = false;
    try {
      await run(kit);
    } catch (err) {
      if (err instanceof Skip) skipped = err.message;
      else bad.push(describeError(err));
      restart = err instanceof RestartNeeded;
    }
    // Lightroom may have been restarted into another catalog meanwhile: nothing is removed there.
    // Nor in one that may hang: the next run takes the photos out.
    const back = restart ? "the photos stay in the catalog until the next run" : refused() ?? (await removePhotos(lr.tools, place.root).then(() => null, describeError));
    if (back) bad.push(`not put back: ${back}`);
    bad.unshift(...steps.filter((s) => !s.ok).map((s) => s.step));
    if (skipped === null && steps.length === 0 && Object.keys(findings).length === 0 && !Object.values(answers).some((a) => a === "y" || a === "n") && bad.length === 0) bad.push("the check looked at nothing");
    const result = { steps, findings, answers, put_back: back === null };
    if (bad.length > 0) return { status: "FAILED", why: bad.join("; "), result, ...(restart ? { then_stop: "Restart Lightroom." } : {}) };
    return skipped === null ? { status: "WORKED", result } : { status: "SKIPPED", why: skipped, result };
  } finally {
    await lr.gate.release();
  }
}

/** After a RestartNeeded: null when Lightroom answers and renders one of the check's photos in time, else what is wrong. The photos stay for the next check to take out. */
export async function stillAnswers(guard: Guard, open: () => Lightroom = connect, ms = ANSWER_MS): Promise<string | null> {
  const lr = open();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve(`Lightroom did not answer and render within ${ms / 1000} s`), ms); });
  const works = async (): Promise<string | null> => {
    await lr.gate.ready(ms);
    const why = guard(lr.client.hello());
    if (why) return why;
    const uuid = rows(await call(lr.tools, "lr_search_photos", { filename: NAME, limit: 1 }), "photos")[0]?.["uuid"];
    if (typeof uuid !== "string") return "no photo of the check's was found to render";
    const { jpeg } = await lr.previews.render({ longEdge: 512, quality: 75, photoUuid: uuid });
    return jpeg.length > 0 ? null : "Lightroom rendered nothing";
  };
  try {
    return await Promise.race([works().catch(describeError), late]);
  } finally {
    clearTimeout(timer);
    await lr.gate.release();
  }
}

export const runOf = (check: ParityCheck): ((kit: Kit) => Promise<void>) | null => ("run" in check ? check.run : null);
