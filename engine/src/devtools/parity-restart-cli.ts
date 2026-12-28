// `npm run parity:restart`: loads a new plugin build without mouse control. Closes Lightroom the way its X button does
// (never by force), opens the checks catalog again and waits for the plugin. Refuses, and closes nothing, while another
// catalog is open. When Lightroom is closed already it only opens it.

import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import type { BridgeClient } from "../bridge/index.js";
import { CATALOG, catalogRefusal } from "./develop-write-probe.js";
import { sleep } from "./batch-probe-lab.js";
import { connect, guarded } from "./parity/kit.js";
import { describeError } from "./phase1-check.js";

const EXE = "C:\\Program Files\\Adobe\\Adobe Lightroom Classic\\Lightroom.exe";
/** Closing writes the catalog; past this a dialog is taken to be open [inference]. */
const CLOSE_MS = 120_000;
/** A start took at most 102 s (mcp\bridge-gate.ts DEFAULT_WAIT_MS). */
const START_MS = 180_000;

type Hello = NonNullable<ReturnType<BridgeClient["hello"]>>;

const running = (): boolean => execFileSync("tasklist", ["/FI", "IMAGENAME eq Lightroom.exe", "/NH"], { encoding: "utf8" }).includes("Lightroom.exe");

async function hello(waitMs: number): Promise<Hello> {
  const lr = connect();
  try {
    await lr.gate.ready(waitMs);
    const h = lr.client.hello();
    if (!h) throw new Error("the plugin did not say who it is");
    return h;
  } finally {
    await lr.gate.release();
  }
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const seconds = (): string => `${Math.round((performance.now() - t0) / 1000)} s`;
  if (running()) {
    const why = catalogRefusal((await hello(60_000)).catalog_path);
    if (why) throw new Error(why);
    // CloseMainWindow asks the window to close, as its X button does; it does not end the process.
    execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-Process Lightroom | ForEach-Object { $_.CloseMainWindow() }"], { stdio: "ignore" });
    while (running()) {
      if (performance.now() - t0 > CLOSE_MS) throw new Error("Lightroom did not close: it may be showing a dialog. It was not ended by force.");
      await sleep(1000);
    }
    console.log(`Lightroom closed (${seconds()})`);
  }
  spawn(EXE, [path.win32.normalize(CATALOG)], { detached: true, stdio: "ignore" }).unref();
  const h = await hello(START_MS);
  const why = guarded(h);
  if (why) throw new Error(why);
  console.log(`Lightroom is open on the checks catalog, plugin ${h.plugin_version}, loaded ${h.process_started_at} (${seconds()})`);
  console.log("Restart: WORKED");
}

main().catch((err: unknown) => {
  console.error(`Restart: FAILED: ${describeError(err)}`);
  process.exitCode = 1;
});
