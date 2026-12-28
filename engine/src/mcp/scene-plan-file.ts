// The plans of lr_sync_scenes (GitHub issue #401) on disk, <log folder>\scene-sync\<id>.json, so that a sync of a whole shoot
// goes on after a restart of the app. Beside each, <id>.progress.jsonl takes one line per photo once Lightroom answered for it. A photo
// written just before a crash has no line and is written again with the same values: one more History step, nothing else.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { MASK_GROUPS } from "../sync/index.js";
import { ToolError } from "./errors.js";

const value = z.union([z.number(), z.boolean(), z.string(), z.array(z.number())]);
const source = z.object({ uuid: z.string(), filename: z.string().nullable(), pipeline: z.enum(["raw", "rendered"]), /** All its canonical settings, to see whether it changed since. */ settings: z.record(z.string(), value) });
const planned = z.object({ uuid: z.string(), filename: z.string().nullable(), w: z.number(), ev: z.number(), far: z.literal(true).optional() });
const planSchema = z.object({
  version: z.literal(1),
  id: z.uuid(),
  made: z.string(),
  catalog: z.string().nullable(),
  parameter_mask: z.array(z.enum(MASK_GROUPS)),
  scenes: z.array(z.object({ scene: z.number(), from: source, to: source.nullable(), photos: z.array(planned) })),
});
export type ScenePlan = z.infer<typeof planSchema>;
export type PlannedScene = ScenePlan["scenes"][number];
const progressLine = z.object({ uuid: z.string(), code: z.string().optional() });

export class PlanFile {
  private readonly dir: string;
  private readonly id: string;

  constructor(logDir: string, id: string) {
    this.dir = path.join(logDir, "scene-sync");
    this.id = id;
  }

  private get progress(): string {
    return path.join(this.dir, `${this.id}.progress.jsonl`);
  }

  save(plan: ScenePlan): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(path.join(this.dir, `${this.id}.json`), JSON.stringify(plan), { flag: "wx" });
  }

  load(): ScenePlan {
    let text: string;
    try {
      text = readFileSync(path.join(this.dir, `${this.id}.json`), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      throw new ToolError("PLAN_NOT_FOUND", "There is no plan with this plan_id in the log folder. Make one: call lr_sync_scenes with a scene_id.", false);
    }
    return planSchema.parse(JSON.parse(text));
  }

  /** The photos tried so far; the code of the one that failed, undefined for one written. The last line about a photo counts. */
  tried(): Map<string, string | undefined> {
    const out = new Map<string, string | undefined>();
    let text = "";
    try {
      text = readFileSync(this.progress, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    for (const raw of text.split("\n")) {
      try {
        const l = progressLine.parse(JSON.parse(raw));
        out.set(l.uuid, l.code);
      } catch {
        // the empty last line, or one cut off by a crash
      }
    }
    return out;
  }

  add(uuid: string, code?: string): void {
    // A line cut off before it must not swallow this one.
    appendFileSync(this.progress, `\n${JSON.stringify({ uuid, ...(code !== undefined ? { code } : {}) })}\n`);
  }
}
