// `npm run maskgrade:check` from the command line (the steps are in maskgrade-check.ts). Run from the repo root with
// Lightroom Classic 16 open on a catalog that `npm run catalog:throwaway` marked, the plugin of this build loaded, and
// Claude Desktop quit (this takes the engine's instance lock). It copies one raw (--fixtures <folder>) into a folder
// beside that catalog, imports the copy and leaves it there: taking photos out can make Lightroom ask. Results:
// %TEMP%\LrC-AVG\maskgrade-check\<time>\ (maskgrade_check.json, before.jpg, after.jpg).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { pluginTakesValues } from "../session/index.js";
import { call, type Step } from "./library-check.js";
import { runMaskGrade } from "./maskgrade-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "maskgrade-check", stamp);
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const SOURCE = "20260907-_OZ80093.NEF";
const redact = (v: unknown): string => `${redactHome(JSON.stringify(v, null, 2), os.homedir())}\n`;

async function main(say: (l: string) => void): Promise<number> {
  if (!existsSync(path.join(FIXTURES, SOURCE))) throw new Error(`${SOURCE} is not in ${FIXTURES}. Nothing was written.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-maskgrade-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(OUT, { recursive: true });
  const steps: Step[] = [];
  const r: Record<string, unknown> = { check: "maskgrade-check", started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    if (!/^(1[6-9]|[2-9]\d)\./.test(client.hello()?.lrc_version ?? "")) throw new Error(`Lightroom ${client.hello()?.lrc_version} is open; this needs 16 or later. Nothing was written.`);
    if (!(await pluginTakesValues(client))) throw new Error("Lightroom runs an older LrC-AVG plugin: File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Nothing was written.");
    const folder = path.join(path.dirname(client.hello()?.catalog_path ?? ""), `maskgrade-${stamp}`);
    mkdirSync(folder);
    copyFileSync(path.join(FIXTURES, SOURCE), path.join(folder, `AVGMG-${stamp.slice(5, 19)}.NEF`));
    const imported = await call(tools, "lr_import_photos", { source: folder });
    const photo = (imported["imported"] as Array<{ uuid: string; path: string }> | undefined)?.[0];
    if (!photo) throw new Error(`the import did not bring the raw in: ${JSON.stringify(imported)}`);
    Object.assign(r, { folder, photo });
    await runMaskGrade({ client, tools, uuid: photo.uuid, say, steps, save: (name, jpeg) => writeFileSync(path.join(OUT, name), jpeg) });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = steps.filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && failed.length === 0;
  Object.assign(r, { steps, failed, headline: worked ? "WORKED" : "FAILED" });
  writeFileSync(path.join(OUT, "maskgrade_check.json"), redact(r));
  say(`Mask color grading check: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Results saved automatically: ${redactHome(path.join(OUT, "maskgrade_check.json"), os.homedir())}`);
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
