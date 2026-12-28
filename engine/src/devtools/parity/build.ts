// Which build a parity run tests, and whether Lightroom runs its plugin. Lightroom loads the plugin from the main
// checkout (File > Plug-in Manager points there), also when a check is started from another git worktree.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const PLUGIN = path.join("plugin", "LrC-AVG.lrplugin");
const git = (...args: string[]): string => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();

/** The commit `dir` is on; with uncommitted changes also a digest of them, new files included, so that a run is never gone on with after an edit. */
export function buildName(dir = "."): string {
  const at = git("-C", dir, "rev-parse", "--show-toplevel");
  const commit = git("-C", at, "rev-parse", "--short=10", "HEAD");
  const added = git("-C", at, "ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
  const changes = git("-C", at, "diff", "HEAD", "--binary");
  if (changes === "" && added.length === 0) return commit;
  const digest = createHash("sha256").update(changes);
  for (const f of added) digest.update(`\0${f}\0`).update(readFileSync(path.join(at, f)));
  return `${commit}+${digest.digest("hex").slice(0, 10)}`;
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
