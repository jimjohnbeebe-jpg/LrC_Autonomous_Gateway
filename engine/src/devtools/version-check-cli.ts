// `npm run version:check` (GitHub issue #394): the built engine started twice as an AI app starts it, read only. First
// with Lightroom open: the tool list and lr_get_catalog_info must match this Lightroom's version. Then Jim quits
// Lightroom, and the same call must answer in about 4 s that it is closed, not 15 s. Claude Desktop quit.
// Report: docs\reports\phase11\VERSION-394.md.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { TOOL_DEFS } from "../mcp/index.js";

const TEMP = path.join(os.tmpdir(), "LrC-AVG");
const OUT = path.join(TEMP, "version-check", new Date().toISOString().replace(/[:.]/g, "-"));
const STATUS = path.join(TEMP, "bridge_status.json");
/** The plugin writes its status file every 2 s; its longest pauses are stalls of Lightroom, mostly under 20 s [handle: bridge.log stall-diag, issue #394]. */
const QUIET_MS = 40_000;
const QUIT_WITHIN_MS = 10 * 60_000;
type Answer = { tools: string[]; start_ms: number; call_ms: number; info: Record<string, any> };

/** One engine: its tool list and lr_get_catalog_info, timed. */
async function ask(): Promise<Answer> {
  const main = fileURLToPath(new URL("../mcp/main.js", import.meta.url));
  const t0 = performance.now();
  const client = new Client({ name: "version-check", version: "0" });
  const env = { ...(process.env as Record<string, string>), LRC_AVG_LOG_DIR: OUT, LRC_AVG_TOOLS: "full", LRC_AVG_READ_ONLY: "false" };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [main], env, stderr: "ignore" }));
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    const t1 = performance.now();
    const answer = await client.callTool({ name: "lr_get_catalog_info", arguments: {} });
    const text = (answer.content as Array<{ text?: string }>).at(-1)?.text ?? "{}";
    return { tools, start_ms: Math.round(t1 - t0), call_ms: Math.round(performance.now() - t1), info: JSON.parse(text) };
  } finally {
    await client.close();
  }
}

/** Resolves once the plugin has stopped writing its status file. */
async function lightroomQuit(): Promise<boolean> {
  const read = (): string => { try { return readFileSync(STATUS, "utf8"); } catch { return ""; } };
  const end = Date.now() + QUIT_WITHIN_MS;
  for (let last = read(), since = Date.now(); Date.now() < end; ) {
    await new Promise((r) => setTimeout(r, 1000));
    const now = read();
    if (now !== last) [last, since] = [now, Date.now()];
    else if (Date.now() - since >= QUIET_MS) return true;
  }
  return false;
}

mkdirSync(OUT, { recursive: true });
const results: Array<{ step: string; ok: boolean; saw: string }> = [];
const step = (name: string, ok: boolean, saw: string): void => {
  results.push({ step: name, ok, saw });
  console.log(`  ${ok ? "OK    " : "FAILED"} ${name}: ${saw}`);
};
const answers: Record<string, unknown> = {};
try {
  console.log("Version check: about three minutes. Nothing in Lightroom is changed.");
  const open = await ask();
  answers["open"] = open;
  const off = ((open.info["features"] as Array<{ feature: string; available: boolean }> | undefined) ?? []).filter((f) => !f.available).map((f) => f.feature);
  const version = open.info["lightroom_version"];
  step("Lightroom answers", typeof version === "string", version ? `Lightroom Classic ${version} in ${(open.call_ms / 1000).toFixed(1)} s` : JSON.stringify(open.info).slice(0, 300));
  if (typeof version === "string") {
    if (!version.startsWith("16.1")) console.log("  Expected Lightroom Classic 16.1: the two lines below are for that version.");
    step("every feature of 16.1 is available", off.length === 0 && Array.isArray(open.info["features"]), off.length === 0 ? "none missing" : off.join(", "));
    step("no tool is left out of the list", open.tools.length === TOOL_DEFS.length, `${open.tools.length} of ${TOOL_DEFS.length} tools; the engine was ready in ${(open.start_ms / 1000).toFixed(1)} s`);
    console.log("\nNow quit Lightroom (File > Exit). This goes on by itself about 40 seconds after it has closed.");
    if (await lightroomQuit()) {
      const closed = await ask();
      answers["closed"] = closed;
      const message = String(closed.info["error"]?.message ?? JSON.stringify(closed.info).slice(0, 200));
      step("closed Lightroom is told soon", closed.call_ms < 7000 && message.includes("closed or still starting"), `${(closed.call_ms / 1000).toFixed(1)} s (before: 15 s): ${message.slice(0, 160)}`);
    } else step("closed Lightroom is told soon", false, "Lightroom was not closed within 10 minutes");
  }
} catch (err) {
  step("the check ran to its end", false, err instanceof Error ? err.message : String(err));
}
const worked = results.length === 4 && results.every((r) => r.ok);
writeFileSync(path.join(OUT, "version_check.json"), `${JSON.stringify({ check: "version-check", at: new Date().toISOString(), worked, results, answers }, null, 2)}\n`);
console.log(`\nVersion check: ${worked ? "WORKED" : "FAILED"}`);
console.log('Results saved automatically. Nothing to copy. Tell Claude Code "done".');
process.exitCode = worked ? 0 : 1;
