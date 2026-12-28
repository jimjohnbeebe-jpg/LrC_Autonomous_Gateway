// What the checks that need only drawn photos share (metadata:check first, GitHub issues #352 and #359): connect, refuse
// an unmarked catalog, draw and import the photos, run the steps, take the photos out again, save the result as JSON and
// print WORKED or FAILED. Such a check asks nothing. It needs Lightroom open on a catalog that `npm run catalog:throwaway`
// marked, the plugin of the same build loaded and Claude Desktop quit (this takes the engine's instance lock).

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { BridgeClient, BridgeError, type CommandName, type CommandPayloads } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { WriteJournal } from "../log/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call, verdict, type Json, type StepLog } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

export type PhotoCheck = StepLog & {
  client: BridgeClient;
  /** The photos' uuids, in the order they were drawn. */
  photos: string[];
  /** Starts every name this run makes: its files, collections and keywords. */
  prefix: string;
  /** A folder of this run's results, kept. */
  outDir: string;
};

export type PhotoCheckPlan = {
  /** The npm script without ":check", also the name of its folder under %TEMP%\LrC-AVG. */
  id: string;
  title: string;
  count: number;
  /** Throws when the loaded plugin is not this build's; it writes nothing. */
  needs: (client: BridgeClient) => Promise<void>;
  steps: (c: PhotoCheck) => Promise<void>;
  /** Takes back what the steps made beside the photos, before the photos go; answers what is left, or null. */
  cleanup?: (c: PhotoCheck) => Promise<string | null>;
};

const OLDER = "Lightroom still runs an older plugin. File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Nothing was written.";

/**
 * Throws unless the plugin refuses `payload` with bad_request and a message that matches `says`: this build's plugin does
 * so before it looks for a photo; an older one does not know the command, or refuses it in other words.
 */
export async function refusedAs<N extends CommandName>(client: BridgeClient, name: N, payload: CommandPayloads[N], says: RegExp): Promise<void> {
  const err: unknown = await client.request(name, payload).then(() => null, (e: unknown) => e);
  if (err !== null && !(err instanceof BridgeError)) throw err;
  if (err === null || err.code !== "bad_request" || !says.test(err.message)) throw new Error(OLDER);
}

const COLORS = ["#a05030", "#3050a0", "#50a030", "#a0a030", "#30a0a0", "#a030a0"];

async function drawAndImport(tools: Tools, dir: string, prefix: string, count: number, uuids: string[]): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const names = Array.from({ length: count }, (_, i) => `${prefix}-${i + 1}.JPG`);
  for (const [i, name] of names.entries()) {
    const jpeg = sharp({ create: { width: 900, height: 600, channels: 3, background: COLORS[i % COLORS.length] as string } }).jpeg();
    writeFileSync(path.join(dir, name), await jpeg.toBuffer());
  }
  const j = await call(tools, "lr_import_photos", { source: dir });
  const got = (j["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
  const found = names.map((name) => got.find((p) => path.win32.basename(p.path) === name)?.uuid);
  uuids.push(...found.filter((u): u is string => u !== undefined));
  if (uuids.length !== count) throw new Error(`the import did not bring every photo in: ${JSON.stringify(j).slice(0, 600)}`);
}

/** This run's photos out of the catalog, their virtual copies included, then their folder deleted; the files stay while a photo may still need them. */
async function removePhotos(tools: Tools, dir: string, prefix: string, uuids: string[]): Promise<{ ok: boolean; answer: unknown }> {
  const found = await call(tools, "lr_search_photos", { filename: prefix, limit: 100 });
  if (!Array.isArray(found["photos"])) return { ok: false, answer: found };
  const all = [...new Set([...uuids, ...(found["photos"] as Array<{ uuid: string }>).map((p) => p.uuid)])];
  const answer = all.length > 0 ? await call(tools, "lr_remove_photos", { uuids: all, confirm: true }) : null;
  if (answer && answer["status"] !== "removed") return { ok: false, answer };
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return { ok: !existsSync(dir), answer };
}

export async function runPhotoCheck(plan: PhotoCheckPlan, say: (l: string) => void): Promise<number> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const base = path.join(os.tmpdir(), "LrC-AVG", `${plan.id}-check`);
  const [outDir, photosDir] = [path.join(base, `run-${stamp}`), path.join(base, `photos-${stamp}`)];
  const prefix = `AVG${plan.id}${stamp.slice(5, 19)}`;
  mkdirSync(outDir, { recursive: true });
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-photo-check-")), engineVersion: ENGINE_VERSION, ensureBridge: (waitMs) => gate.ready(waitMs), hud: false, journal: new WriteJournal(path.join(outDir, "writes.jsonl")) });
  const c: PhotoCheck = { tools, say, steps: [], client, photos: [], prefix, outDir };
  const r: Json = { check: plan.id, started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  let writes = false;
  let left: string | null = null;
  let back = { ok: true, answer: null as unknown };
  say(plan.title);
  try {
    await gate.ready();
    Object.assign(r, { plugin_version: client.hello()?.plugin_version, lrc_version: client.hello()?.lrc_version });
    requireThrowaway(client);
    await plan.needs(client);
    writes = true;
    say(`Importing ${plan.count} photos: do not click in Lightroom until this window says WORKED or FAILED.`);
    await drawAndImport(tools, photosDir, prefix, plan.count, c.photos);
    await plan.steps(c);
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    if (writes) {
      say("Putting everything back.");
      left = plan.cleanup ? await plan.cleanup(c).catch((err: unknown) => describeError(err)) : null;
      back = await removePhotos(tools, photosDir, prefix, c.photos).catch((err: unknown) => ({ ok: false, answer: describeError(err) }));
    }
    await gate.release();
  }
  const putBack = back.ok && left === null;
  const v = verdict(c.steps, [], putBack);
  const worked = v.worked && r["errors"] === undefined;
  Object.assign(r, { steps: c.steps, put_back: writes ? { ...back, left } : "nothing was written", lines: v.lines, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(outDir, `${plan.id}_check.json`);
  writeFileSync(file, redactHome(JSON.stringify(r, null, 2), os.homedir()) + "\n");
  for (const line of ["", ...v.lines.map((l) => `  ${l}`), "", `${plan.title}: ${worked ? "WORKED" : "FAILED"}`]) say(line);
  say(writes ? `put back: ${putBack ? "YES" : "NO"}` : "put back: YES (nothing was written)");
  if (left !== null) say(`  Left in Lightroom: ${left}`);
  if (!back.ok) say(`  Photos whose names start with ${prefix} may still be in the catalog: select them in the Library grid, Photo > Remove Photos..., Remove from Lightroom.`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  return worked ? 0 : 1;
}

/** Runs the plan as a command. exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts). */
export function photoCheckMain(plan: PhotoCheckPlan): void {
  runPhotoCheck(plan, (line) => console.log(line)).then(
    (code) => { process.exitCode = code; },
    (err: unknown) => {
      console.error(describeError(err));
      process.exitCode = 1;
    },
  );
}
