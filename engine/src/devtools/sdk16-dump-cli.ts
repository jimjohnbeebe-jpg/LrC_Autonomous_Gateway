// `npm run sdk16:dump` from the command line (the steps are in sdk16-dump.ts). Run from the repo root with Lightroom
// Classic 16 open on a catalog that `npm run catalog:throwaway` marked. It copies one raw and one JPEG (--fixtures
// <folder>) into a folder beside that catalog, imports the copies and leaves them there: taking photos out can make
// Lightroom ask. Results: %TEMP%\LrC-AVG\sdk16-dump\<time>\ (sdk16_dump.json, dumps\*.json).

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { runDump, type DumpPhoto } from "./sdk16-dump.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "sdk16-dump", stamp);
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80093.jpg"];
const redact = (v: unknown): string => `${redactHome(JSON.stringify(v, null, 2), os.homedir())}\n`;

async function main(say: (l: string) => void): Promise<number> {
  const lost = SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Nothing was written.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-sdk16-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(path.join(OUT, "dumps"), { recursive: true });
  const r: Record<string, unknown> = { check: "sdk16-dump", started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    requireThrowaway(client);
    if (!/^1[6-9]\./.test(client.hello()?.lrc_version ?? "")) throw new Error(`Lightroom ${client.hello()?.lrc_version} is open; this needs 16 or later. Nothing was written.`);
    const folder = path.join(path.dirname(client.hello()?.catalog_path ?? ""), `sdk16-${stamp}`);
    mkdirSync(folder);
    for (const f of SOURCES) copyFileSync(path.join(FIXTURES, f), path.join(folder, `AVG16-${path.extname(f).slice(1)}-${stamp.slice(5, 19)}${path.extname(f)}`));
    const answer = await call(tools, "lr_import_photos", { source: folder });
    const got = (answer["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
    const photo = (ext: string): DumpPhoto => {
      const p = got.find((g) => path.extname(g.path).toLowerCase() === ext);
      if (!p) throw new Error(`the import did not bring the ${ext} in: ${JSON.stringify(answer)}`);
      return { uuid: p.uuid, filename: path.basename(p.path) };
    };
    const [raw, rendered] = [photo(".nef"), photo(".jpg")];
    Object.assign(r, { folder, raw, rendered });
    r["steps"] = await runDump({ client, raw, rendered, stamp, say, save: (label, dump) => writeFileSync(path.join(OUT, "dumps", `sdk16_${label}.json`), redact(dump)) });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = ((r["steps"] as Array<{ step: string; ok: boolean }> | undefined) ?? []).filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && failed.length === 0;
  Object.assign(r, { failed, headline: worked ? "WORKED" : "FAILED" });
  writeFileSync(path.join(OUT, "sdk16_dump.json"), redact(r));
  say(`SDK 16 dump: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Results saved automatically: ${redactHome(path.join(OUT, "sdk16_dump.json"), os.homedir())}`);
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
