// `npm run aistatus:check` from the command line (the steps are in aistatus-check.ts). Run from the repo root with
// Lightroom Classic open on a catalog that `npm run catalog:throwaway` marked. It copies two raws (--fixtures
// <folder>) into a folder beside that catalog, imports the copies and leaves them there: taking photos out can make
// Lightroom ask. Result: %TEMP%\LrC-AVG\aistatus-check\<time>\aistatus_check.json.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BridgeClient, BridgeError } from "../bridge/index.js";
import { IntentLibrary } from "../intents/index.js";
import { acquireInstanceLock, BridgeGate, devOverrides, ENGINE_VERSION, Tools } from "../mcp/index.js";
import { SESSION_SILENCE_MS } from "../mcp/bridge-gate.js";
import { loadDefaultParamMap } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { runCheck, type CheckPhoto, type CheckStep } from "./aistatus-check.js";
import { call } from "./library-check.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";
import { requireThrowaway } from "./throwaway.js";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const OUT = path.join(os.tmpdir(), "LrC-AVG", "aistatus-check", stamp);
const at = process.argv.indexOf("--fixtures");
const FIXTURES = at > 0 ? path.resolve(process.argv[at + 1] ?? "") : path.join(process.cwd(), "fixtures");
const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80099.NEF"];
const redact = (v: unknown): string => `${redactHome(JSON.stringify(v, null, 2), os.homedir())}\n`;

/** A plugin without ai_status is an older build: said before anything is written. */
async function requireThisBuild(client: BridgeClient): Promise<void> {
  try {
    await client.request("ai_status", { photo_uuids: ["AVG-build-check"] });
  } catch (err) {
    if (err instanceof BridgeError && err.code === "unknown_command") {
      throw new Error("Wrong build: Lightroom runs a plugin without ai_status. File > Plug-in Manager, LrC-AVG, Reload Plug-in, then run this again. Nothing was written.");
    }
    throw err;
  }
}

async function main(say: (l: string) => void): Promise<number> {
  const lost = SOURCES.filter((f) => !existsSync(path.join(FIXTURES, f)));
  if (lost.length > 0) throw new Error(`not in ${FIXTURES}: ${lost.join(", ")}. Nothing was written.`);
  const dev = devOverrides();
  const map = loadDefaultParamMap();
  const client = new BridgeClient({ engineVersion: ENGINE_VERSION, log: (m) => console.error(`  (${m})`), silenceAllowanceMs: () => SESSION_SILENCE_MS, ...dev.bridge });
  const gate = new BridgeGate(client, () => acquireInstanceLock(dev.lockPort));
  const tools = new Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "lrc-avg-aistatus-")), engineVersion: ENGINE_VERSION, ensureBridge: (ms) => gate.ready(ms), hud: false });
  mkdirSync(OUT, { recursive: true });
  const r: Record<string, unknown> = { check: "aistatus-check", started: stamp, node: process.version, engine_version: ENGINE_VERSION };
  try {
    await gate.ready(120_000);
    r["hello"] = client.hello();
    await requireThisBuild(client);
    requireThrowaway(client);
    const folder = path.join(path.dirname(client.hello()?.catalog_path ?? ""), `aistatus-${stamp}`);
    mkdirSync(folder);
    SOURCES.forEach((f, i) => copyFileSync(path.join(FIXTURES, f), path.join(folder, `AVG350-${stamp.slice(5, 19)}-${i + 1}${path.extname(f)}`)));
    const answer = await call(tools, "lr_import_photos", { source: folder });
    const got = (answer["imported"] as Array<{ uuid: string; path: string }> | undefined) ?? [];
    const photos: CheckPhoto[] = got.map((p) => ({ uuid: p.uuid, filename: path.basename(p.path) })).sort((a, b) => a.filename.localeCompare(b.filename));
    const [masked, denoised] = photos;
    if (!masked || !denoised) throw new Error(`the import did not bring both raws in: ${JSON.stringify(answer)}`);
    Object.assign(r, { folder, masked, denoised });
    r["steps"] = await runCheck({ client, masked, denoised, say, tool: (name, args) => call(tools, name, args) });
  } catch (err) {
    r["errors"] = [describeError(err)];
    say(`Stopped: ${describeError(err)}`);
  } finally {
    await gate.release();
  }
  const failed = ((r["steps"] as CheckStep[] | undefined) ?? []).filter((s) => !s.ok).map((s) => s.step);
  const worked = r["errors"] === undefined && failed.length === 0;
  Object.assign(r, { failed, headline: worked ? "WORKED" : "FAILED" });
  writeFileSync(path.join(OUT, "aistatus_check.json"), redact(r));
  say(`AI status check: ${worked ? "WORKED" : `FAILED${failed.length ? ` (${failed.join("; ")})` : ""}`}`);
  say(`Result saved automatically: ${redactHome(path.join(OUT, "aistatus_check.json"), os.homedir())}`);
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
