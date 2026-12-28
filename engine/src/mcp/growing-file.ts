// A JSON file that grows over several calls (issue #369): { "exported", "photos": [ ... ], "count" }. After every call it is
// whole, valid JSON, and only the new rows are written, so thousands of photos are never held in memory. The first write
// uses flag "wx", which fails when the file is there [handle: https://nodejs.org/api/fs.html#file-system-flags, "'wx': Like
// 'w' but fails if the path exists"]; a later one goes on only with the very file it left (its size), else it refuses.

import { promises as fs } from "node:fs";
import path from "node:path";
import { ToolError } from "./errors.js";

const tail = (count: number): string => `\n  ],\n  "count": ${count}\n}\n`;
const rowText = (row: unknown): string => `\n${JSON.stringify(row, null, 2).replace(/^/gm, "    ")}`;

export class GrowingFile {
  readonly file: string;
  private readonly started: string;
  private count = 0;
  /** What this file's size was when it was left; null before the first write. */
  private size: number | null = null;

  constructor(file: string, started: string) {
    this.file = file;
    this.started = started;
  }

  async add(rows: readonly unknown[]): Promise<void> {
    const count = this.count + rows.length;
    const text = rows.map(rowText).join(",");
    try {
      if (this.size === null) {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        await fs.writeFile(this.file, `{\n  "exported": ${JSON.stringify(this.started)},\n  "photos": [${text}${tail(count)}`, { flag: "wx" });
      } else if (rows.length > 0) {
        await this.append(`${this.count > 0 ? "," : ""}${text}${tail(count)}`, this.size - Buffer.byteLength(tail(this.count)));
      }
      this.size = (await fs.stat(this.file)).size;
      this.count = count;
    } catch (err) {
      if (err instanceof ToolError) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      throw new ToolError(code === "EEXIST" ? "FILE_EXISTS" : "WRITE_FAILED", `Could not write ${this.file}: ${(err as Error).message}. Nothing was overwritten.`, code !== "EEXIST");
    }
  }

  private async append(text: string, at: number): Promise<void> {
    const handle = await fs.open(this.file, "r+");
    try {
      if ((await handle.stat()).size !== this.size) throw new ToolError("FILE_CHANGED", `${this.file} was changed since the last call, so nothing is added to it. Start a new export: call without export_id.`, false);
      await handle.write(text, at); // longer than the tail it replaces, so nothing old is left behind it
    } finally {
      await handle.close();
    }
  }
}
