// How much memory Lightroom has taken, for a check of a call that may leave it working. Its private memory, not the RAM in
// use that Windows' task list shows: around a detection of people the first went up by 2.3 GB while the second went up by 0.6
// [reported by the parity lead thread from the PC's log of run-2026-12-28T18-32-39-199Z, Lightroom 16.1].

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const ASK = "(Get-Process Lightroom | Measure-Object PrivateMemorySize64 -Maximum).Maximum";

/** The megabytes in PowerShell's answer in bytes; null without a number. */
export function megabytes(answer: string): number | null {
  const bytes = /^\s*(\d+)\s*$/.exec(answer)?.[1];
  return bytes === undefined ? null : Math.round(Number(bytes) / 1024 ** 2);
}

/** Null on another system, or when it cannot be read. */
export async function lightroomMemory(): Promise<number | null> {
  if (process.platform !== "win32") return null;
  try {
    const { stdout } = await promisify(execFile)("powershell", ["-NoProfile", "-NonInteractive", "-Command", ASK], { timeout: 20_000, windowsHide: true });
    return megabytes(stdout);
  } catch {
    return null;
  }
}
