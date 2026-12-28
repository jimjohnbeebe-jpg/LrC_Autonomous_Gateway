// Old logs that nothing reads any more, deleted when the engine takes the Lightroom lock, with the previews (mcp\main.ts,
// GitHub issue #406): the tool log's day files after 90 days (tool-log.ts) and the Deck's after 30, one file for each start
// of the Deck (hud\src-tauri\src\log.rs). Only files with exactly those names, in exactly those two folders, by the day of
// their last write: never a session log, a recipe, a look, a metadata file or the write journal, and never through a link.
// A folder named in LRC_AVG_LOG_DIR is left alone: it was chosen, and on Jim's PC it is the repo's logs\, whose day files
// the reports cite.

import { lstatSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultLogDir } from "./tool-log.js";

const DAY_MS = 86_400_000;
export const KEEP_TOOL_LOG_DAYS = 90;
export const KEEP_DECK_LOG_DAYS = 30;
const TOOL_LOG = /^engine-\d{8}\.jsonl$/;
const DECK_LOG = /^hud_\d+_\d+\.jsonl$/;

export const defaultDeckLogDir = (): string => path.join(os.tmpdir(), "LrC-AVG", "hud");

function tidy(dir: string, name: RegExp, days: number, now: number): number {
  let deleted = 0;
  try {
    // Neither the folder nor LrC-AVG above it may be a link (Greptile, PR #460).
    if (![path.dirname(dir), dir].every((d) => lstatSync(d).isDirectory())) return 0;
    for (const entry of readdirSync(dir)) {
      if (!name.test(entry)) continue;
      const file = path.join(dir, entry);
      try {
        const s = lstatSync(file);
        if (!s.isFile() || now - s.mtimeMs <= days * DAY_MS) continue;
        unlinkSync(file);
        deleted++;
      } catch {
        // Open in another program, or gone already: the next start tries again.
      }
    }
  } catch {
    // No such folder yet.
  }
  return deleted;
}

const real = (dir: string): string => {
  try {
    return realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
};

/** The default folder of the tool log, or null when LRC_AVG_LOG_DIR names that very folder (Greptile, PR #460). */
function unchosenToolLogs(): string | null {
  const chosen = process.env["LRC_AVG_LOG_DIR"];
  const dir = defaultLogDir({ ...process.env, LRC_AVG_LOG_DIR: undefined });
  return chosen && real(chosen).toLowerCase() === real(dir).toLowerCase() ? null : dir;
}

/** Never throws. Returns how many files were deleted. */
export function tidyLogs(dirs: { tools?: string; deck?: string } = {}, now = Date.now()): number {
  const tools = dirs.tools ?? unchosenToolLogs();
  return (tools === null ? 0 : tidy(tools, TOOL_LOG, KEEP_TOOL_LOG_DAYS, now)) + tidy(dirs.deck ?? defaultDeckLogDir(), DECK_LOG, KEEP_DECK_LOG_DAYS, now);
}
