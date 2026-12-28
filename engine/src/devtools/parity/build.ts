// Which build a parity run tests, and whether Lightroom runs its plugin. Lightroom loads the plugin from the main
// checkout (File > Plug-in Manager points there), also when a check is started from another git worktree.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const PLUGIN = path.join("plugin", "LrC-AVG.lrplugin");
const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8" }).trim();

/** The commit this folder is on, "+changes" when tracked files differ from it. */
export function buildName(): string {
  return git("rev-parse", "--short=10", "HEAD") + (git("status", "--porcelain", "--untracked-files=no") === "" ? "" : "+changes");
}

export type PluginFiles = { text: Map<string, string>; newest: number };
export function pluginFiles(dir: string): PluginFiles {
  const files = readdirSync(dir).filter((f) => f.endsWith(".lua"));
  return {
    text: new Map(files.map((f) => [f, readFileSync(path.join(dir, f), "utf8").replaceAll("\r\n", "\n")])),
    newest: Math.max(...files.map((f) => statSync(path.join(dir, f)).mtimeMs)),
  };
}

/** Why the loaded plugin is not this build's, or null. `startedAt`: when Lightroom loaded it (hello.process_started_at). */
export function pluginProblem(ours: PluginFiles, loaded: PluginFiles, startedAt: string | undefined): string | null {
  const names = [...new Set([...ours.text.keys(), ...loaded.text.keys()])].filter((f) => ours.text.get(f) !== loaded.text.get(f));
  if (names.length > 0) return `the main folder, where Lightroom loads the plugin, has another build than this one (${names.slice(0, 5).join(", ")}). Nothing was written.`;
  const since = Date.parse(startedAt ?? "");
  // process_started_at has whole seconds.
  if (Number.isNaN(since) || loaded.newest >= since + 1000) return "Lightroom loaded the plugin before its files last changed: run npm run parity:restart, or File > Plug-in Manager, LrC-AVG, Reload Plug-in. Nothing was written.";
  return null;
}

export function loadedPluginProblem(startedAt: string | undefined): string | null {
  const main = path.dirname(path.resolve(git("rev-parse", "--git-common-dir")));
  return pluginProblem(pluginFiles(path.resolve(PLUGIN)), pluginFiles(path.join(main, PLUGIN)), startedAt);
}
