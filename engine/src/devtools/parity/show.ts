// A picture for Jim, opened in Windows' own viewer, so that a question about it needs no file to be looked for.

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

/** Saves `jpeg` as `name` in the check's folder `out` and opens it. Nothing opens on another system; the file is there. */
export function showPicture({ out }: { out: string }, name: string, jpeg: Buffer): string {
  const file = path.join(out, name);
  writeFileSync(file, jpeg);
  if (process.platform === "win32") spawn("explorer.exe", [file], { detached: true, stdio: "ignore" }).on("error", () => undefined).unref();
  return file;
}
