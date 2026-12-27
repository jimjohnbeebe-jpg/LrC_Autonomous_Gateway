// `npm run export-preset:check` from the command line (the steps are in export-preset-check.ts). Run from the repo root
// with Lightroom Classic open on a catalog that `npm run catalog:throwaway` marked. It copies one raw twice (--fixtures
// <folder>) into a folder beside that catalog, imports the copies and leaves them there: taking photos out can make
// Lightroom ask. Results: %TEMP%\LrC-AVG\export-preset-check\<time>\ (export_preset_check.json, presets\, files\).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { runPresetSteps } from "./export-preset-check.js";
import { call, type Step } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "export-preset-check", stamp);
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const SOURCE = "20260907-_OZ80093.NEF";

async function main(say: (l: string) => void): Promise<number> {
  if (!existsSync(path.join(FIXTURES, SOURCE))) throw new Error(`not in ${FIXTURES}: ${SOURCE}. Nothing was written.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const presetDir = path.join(OUT, "presets");
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-ep-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false, exportPresetRoots: [{ scope: "user", dir: presetDir }] });
  mkdirSync(presetDir, { recursive: true });
  const steps: Step[] = [];
  const r: Record<string, unknown> = { check: "export-preset-check", started: stamp, node: process.version, engine_version: ENGINE_VERSION, steps };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    const folder = path.join(path.dirname(client.hello()?.catalog_path ?? ""), `export-preset-${stamp}`);
    mkdirSync(folder);
    for (const n of ["a", "b"]) copyFileSync(path.join(FIXTURES, SOURCE), path.join(folder, `AVGEP-${stamp.slice(5, 19)}-${n}.NEF`));
    const answer = await call(tools, "lr_import_photos", { source: folder });
    const got = (answer["imported"] as Array<{ uuid: string }> | undefined) ?? [];
    if (got.length !== 2) throw new Error(`the import did not bring both copies in: ${JSON.stringify(answer)}`);
    Object.assign(r, { folder, photos: got });
    await runPresetSteps({ tools, say, steps, raws: [got[0]!.uuid, got[1]!.uuid], presetDir, outDir: path.join(OUT, "files") });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = steps.filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && failed.length === 0;
  Object.assign(r, { failed, headline: worked ? "WORKED" : "FAILED" });
  const result = path.join(OUT, "export_preset_check.json");
  writeFileSync(result, `${redactHome(JSON.stringify(r, null, 2), os.homedir())}\n`);
  say(`Export preset check: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Results saved automatically: ${redactHome(result, os.homedir())}`);
  return worked ? 0 : 1;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main((line) => console.log(line)).then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err));
    process.exitCode = 1;
  },
);
