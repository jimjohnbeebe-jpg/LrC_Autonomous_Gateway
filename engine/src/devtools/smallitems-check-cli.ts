// `npm run smallitems:check` from the command line (the steps are in smallitems-check.ts). Run from the repo root with
// Lightroom Classic 16 open on a catalog that `npm run catalog:throwaway` marked, the plugin of this build loaded, and
// Claude Desktop quit (this takes the engine's instance lock). It copies four raws and a JPEG (--fixtures <folder>)
// into a folder beside that catalog, imports them and leaves them there: taking photos out can make Lightroom ask. Results:
// %TEMP%\LrC-AVG\smallitems-check\<time>\ (smallitems_check.json).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { requireAmount } from "../presets/index.js";
import { call, type Step } from "./library-check.js";
import { runSmallItems } from "./smallitems-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "smallitems-check", stamp);
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80099.NEF", "20260906-_OZ80005.NEF", "20260110-_Z8A0173.NEF", "20260907-_OZ80093.jpg"];
const redact = (v: unknown): string => `${redactHome(JSON.stringify(v, null, 2), os.homedir())}\n`;

async function main(say: (l: string) => void): Promise<number> {
  const lost = SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Nothing was written.`);
  say("Preset amount, History setting, reference look: about two minutes, no questions. Do not click in Lightroom until it is done.");
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-smallitems-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(OUT, { recursive: true });
  const steps: Step[] = [];
  const r: Record<string, unknown> = { check: "smallitems-check", started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    if (!/^(1[6-9]|[2-9]\d)\./.test(client.hello()?.lrc_version ?? "")) throw new Error(`Lightroom ${client.hello()?.lrc_version} is open; this needs 16 or later. Nothing was written.`);
    await requireAmount(client); // an older plugin is refused, nothing written
    const folder = path.join(path.dirname(client.hello()?.catalog_path ?? ""), `smallitems-${stamp}`);
    mkdirSync(folder);
    const names = SOURCES.map((f, i) => `AVGSI-${stamp.slice(5, 19)}-${i + 1}${path.extname(f)}`);
    for (const [i, f] of SOURCES.entries()) copyFileSync(path.join(FIXTURES, f), path.join(folder, names[i] as string));
    const imported = await call(tools, "lr_import_photos", { source: folder });
    const got = (imported["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
    const uuids = names.map((n) => got.find((g) => path.basename(g.path) === n)?.uuid).filter((u) => u !== undefined);
    if (uuids.length !== names.length) throw new Error(`the import did not bring every photo in: ${JSON.stringify(imported).slice(0, 600)}`);
    Object.assign(r, { folder, uuids });
    await runSmallItems({ client, map, tools, stamp, say, steps }, { raw: uuids[0] as string, others: uuids.slice(1, 4), jpeg: uuids[4] as string });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = steps.filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && failed.length === 0;
  Object.assign(r, { steps, failed, headline: worked ? "WORKED" : "FAILED" });
  writeFileSync(path.join(OUT, "smallitems_check.json"), redact(r));
  say(`Small items check: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Results saved automatically: ${redactHome(path.join(OUT, "smallitems_check.json"), os.homedir())}`);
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
