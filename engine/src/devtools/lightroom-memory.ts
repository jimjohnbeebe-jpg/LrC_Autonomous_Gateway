// How much memory Lightroom holds, for a check of a call that may leave it working: Windows' own task list, read only.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** The megabytes in tasklist's CSV line, whose number is grouped as Windows' language has it ("1,234,567 K", "1.234.567 K"); null without one. */
export function megabytes(csv: string): number | null {
  const last = csv.split(/\r?\n/).filter((l) => /^"lightroom\.exe"/i.test(l)).map((l) => l.split('","').at(-1) ?? "");
  const sizes = last.map((v) => Number(v.replace(/\D/g, ""))).filter((n) => n > 0);
  return sizes.length > 0 ? Math.round(Math.max(...sizes) / 1024) : null;
}

/** Null on another system, or when it cannot be read. */
export async function lightroomMemory(): Promise<number | null> {
  if (process.platform !== "win32") return null;
  try {
    const { stdout } = await promisify(execFile)("tasklist", ["/FI", "IMAGENAME eq Lightroom.exe", "/FO", "CSV", "/NH"], { timeout: 10_000, windowsHide: true });
    return megabytes(stdout);
  } catch {
    return null;
  }
}
