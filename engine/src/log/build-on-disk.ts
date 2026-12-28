// Whether the engine on disk is another one than the engine that runs (GitHub issue #402): an AI app keeps the engine it
// started, so after an update or a rebuild the chat goes on with the old one until the app restarts it. Compared: the
// version in package.json, and when the entry file was written, which a build does each time. The whole tree is not hashed.

import { readFileSync, statSync } from "node:fs";
import path from "node:path";

export type Build = { version: string | null; built: string | null };

/** The build at `mainJs` (dist\mcp\main.js) as it is on disk now; nulls where it cannot be read. */
export function buildOnDisk(mainJs: string): Build {
  const read = <T>(fn: () => T): T | null => {
    try {
      return fn();
    } catch {
      return null;
    }
  };
  const version = read(() => (JSON.parse(readFileSync(path.join(path.dirname(mainJs), "..", "..", "package.json"), "utf8")) as { version?: unknown }).version);
  return { version: typeof version === "string" ? version : null, built: read(() => statSync(mainJs).mtime.toISOString()) };
}

export type EngineChange = { running: string; on_disk: string; note: string };

/** What to tell when `now` is another build than the one that `started`; null when it is the same, or when either cannot be read. */
export function engineChanged(started: Build, now: Build): EngineChange | null {
  const [newVersion, rebuilt] = [started.version !== null && now.version !== null && started.version !== now.version, started.built !== null && now.built !== null && started.built !== now.built];
  if (!newVersion && !rebuilt) return null;
  return {
    running: started.version ?? "unknown",
    on_disk: newVersion ? (now.version as string) : `${now.version ?? "unknown"}, built again at ${now.built}`,
    note: "This chat still uses the LrC-AVG engine it started with. Tell the user: to use the one now installed, end any open edit, then quit and start this app again (in Claude Code: /mcp, then reconnect lrc-avg).",
  };
}
