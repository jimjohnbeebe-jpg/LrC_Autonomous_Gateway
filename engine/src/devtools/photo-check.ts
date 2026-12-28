// What the unattended Lightroom checks of the parity run share: connect, refuse any catalog that is not marked as a
// throwaway one, refuse a Lightroom or plugin that is too old, copy the fixtures photos into a new folder beside the
// catalog, import the copies, run the steps and write the verdict. The copies are left there: taking photos out can
// make Lightroom ask. A check's own CLI file holds only its name, its photos and its steps (first: changemap-check-cli.ts).
// `--fixtures <folder>` names the photos' folder (default fixtures\). Needs Claude Desktop quit (the engine's instance lock).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient, lrcOlderThan } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, TOOL_DEFS, toToolError, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call, type Json, type Step } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

export type PhotoCheck = {
  client: BridgeClient;
  tools: Tools;
  /** The imported copies, in the order of `files`. */
  uuids: string[];
  say: (l: string) => void;
  steps: Step[];
  save: (name: string, data: Buffer) => void;
};
export type CheckSpec = {
  /** The command's name and its results folder: %TEMP%\LrC-AVG\<name>\<time>\. */
  name: string;
  title: string;
  files: readonly string[];
  /** The lowest Lightroom version the steps mean anything on, as "16.0". */
  lightroom: string;
  run: (c: PhotoCheck) => Promise<void>;
};

/** A tool's answer with its image, or `{ code, message }` when it refused. */
export async function callShown(tools: Tools, name: string, args: Json): Promise<{ json: Json; image: Buffer | null }> {
  const def = TOOL_DEFS.find((d) => d.name === name);
  if (!def) return { json: { code: "NO_SUCH_TOOL", message: `this engine has no ${name}` }, image: null };
  try {
    const out = await def.run(tools, def.schema.parse(args) as Json);
    return { json: out.json, image: out.image ?? null };
  } catch (err) {
    const e = toToolError(err);
    return { json: { code: e.code, message: e.message, details: e.details }, image: null };
  }
}

function fixturesFolder(argv: readonly string[]): string {
  const at = argv.indexOf("--fixtures");
  return at > 0 ? path.resolve(argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
}

/** Copy the photos beside the catalog and import them; their uuids in the order of `files`. */
async function importCopies(tools: Tools, spec: CheckSpec, from: string, catalog: string, stamp: string): Promise<{ folder: string; uuids: string[] }> {
  const folder = path.join(path.dirname(catalog), `${spec.name.replace(/[^a-z0-9]+/gi, "-")}-${stamp}`);
  mkdirSync(folder);
  const names = spec.files.map((f, i) => `AVG${i + 1}-${stamp.slice(5, 19)}${path.extname(f)}`);
  spec.files.forEach((f, i) => copyFileSync(path.join(from, f), path.join(folder, names[i] as string)));
  const answer = await call(tools, "lr_import_photos", { source: folder });
  const imported = (answer["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
  const uuids = names.map((n) => imported.find((p) => path.win32.basename(p.path).toLowerCase() === n.toLowerCase())?.uuid);
  if (uuids.some((u) => u === undefined)) throw new Error(`the import did not bring every photo in: ${JSON.stringify(answer)}`);
  return { folder, uuids: uuids as string[] };
}

/**
 * The settings page as read, but with Mode "autonomous": under "Approve each pass" every pass after the first would
 * wait for an approval nobody is there to give (Greptile, PR #429). Only this check's engine sees it; the page in
 * Lightroom is not changed.
 */
function withoutApprovals(client: BridgeClient): void {
  const request = client.request.bind(client);
  client.request = (async (...args: Parameters<typeof request>) => {
    const answer = await request(...args);
    return args[0] === "get_prefs" ? { ...answer, mode: "autonomous" } : answer;
  }) as typeof client.request;
}

async function main(spec: CheckSpec, say: (l: string) => void): Promise<number> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.join(os.tmpdir(), "LrC-AVG", spec.name.replace(":", "-"), stamp);
  const fixtures = fixturesFolder(process.argv);
  for (const f of spec.files) if (!existsSync(path.join(fixtures, f))) throw new Error(`${f} is not in ${fixtures}. Nothing was written.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  withoutApprovals(client);
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-check-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(out, { recursive: true });
  const steps: Step[] = [];
  const result: Json = { check: spec.name, started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  try {
    await gate.ready(120_000);
    const hello = client.hello();
    result["hello"] = hello;
    requireThrowaway(client);
    if (lrcOlderThan(hello?.lrc_version, spec.lightroom)) throw new Error(`Lightroom ${hello?.lrc_version} is open; this needs ${spec.lightroom} or later. Nothing was written.`);
    const { folder, uuids } = await importCopies(tools, spec, fixtures, hello?.catalog_path ?? "", stamp);
    Object.assign(result, { folder, uuids });
    await spec.run({ client, tools, uuids, say, steps, save: (name, data) => writeFileSync(path.join(out, name), data) });
  } catch (err) {
    result["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = steps.filter((s) => !s.ok).map((s) => s.step);
  const worked = result["errors"] === undefined && steps.length > 0 && failed.length === 0;
  Object.assign(result, { steps, failed, headline: worked ? "WORKED" : "FAILED" });
  const file = path.join(out, "result.json");
  writeFileSync(file, `${redactHome(JSON.stringify(result, null, 2), os.homedir())}\n`);
  say(`${spec.title}: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Results saved automatically: ${redactHome(file, os.homedir())}`);
  return worked ? 0 : 1;
}

/** Run a check from the command line. exitCode, not process.exit(): exiting at once can cut off the last lines on Windows (phase1-check-cli.ts). */
export function runPhotoCheck(spec: CheckSpec): void {
  main(spec, (line) => console.log(line)).then(
    (code) => { process.exitCode = code; },
    (err: unknown) => {
      console.error(describeError(err));
      process.exitCode = 1;
    },
  );
}
