// The plans of lr_sync_scenes (GitHub issue #401) on disk, <log folder>\scene-sync\<id>.json, so that a sync of a whole shoot
// goes on after a restart of the app. Beside each, <id>.progress.jsonl takes two lines per photo: one before it is written, with a
// fingerprint of its settings, and one once Lightroom answered. A photo with only the first was cut off; scene-targets.ts looks at it.

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { MASK_GROUPS } from "../sync/index.js";
import { ToolError } from "./errors.js";

const value = z.union([z.number(), z.boolean(), z.string(), z.array(z.number())]);
const source = z.object({ uuid: z.string(), filename: z.string().nullable(), pipeline: z.enum(["raw", "rendered"]), /** All its canonical settings, to see whether it changed since. */ settings: z.record(z.string(), value) });
const planned = z.object({ uuid: z.string(), filename: z.string().nullable(), w: z.number(), ev: z.number(), far: z.literal(true).optional(), /** Taken a while from the edited photo: its shift is checked on a render (sync\hold-back.ts). */ check: z.literal(true).optional() });
const planSchema = z.object({
  version: z.literal(1),
  id: z.uuid(),
  made: z.string(),
  catalog: z.string().nullable(),
  parameter_mask: z.array(z.enum(MASK_GROUPS)),
  /** Photos edited, or rejected, by the time they are written are left alone. */
  skip_edited: z.boolean(),
  skip_rejected: z.boolean(),
  scenes: z.array(z.object({ scene: z.number(), /** Its first and last capture time. */ span: z.tuple([z.number(), z.number()]), from: source, to: source.nullable(), photos: z.array(planned) })),
});
export type ScenePlan = z.infer<typeof planSchema>;
export type PlannedScene = ScenePlan["scenes"][number];
/** The code of a photo tried before whose settings could not be read this time: its last try stays the one that counts. */
export const NOT_READ = "NOT_READ";
const progressLine = z.object({ uuid: z.string(), started: z.literal(true).optional(), was: z.string().optional(), code: z.string().optional(), is: z.string().optional() });
/** The last try of a photo: its settings before (`was`) and, when it failed, after (`is`), as fingerprints; `ended`: Lightroom answered. */
export type Attempt = { was?: string | undefined; is?: string | undefined; ended: boolean };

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
    return new Map(this.lines().filter((l) => !l.started).map((l) => [l.uuid, l.code]));
  }

  /** The photos a write was begun for. */
  attempts(): Map<string, Attempt> {
    const out = new Map<string, Attempt>();
    for (const l of this.lines()) {
      const begun = out.get(l.uuid);
      if (l.started) out.set(l.uuid, { was: l.was, ended: false });
      else if (begun) out.set(l.uuid, { was: begun.was, is: l.is ?? begun.is, ended: begun.ended || l.code !== NOT_READ }); // not looked at: as it was
    }
    return out;
  }

  private lines(): Array<z.infer<typeof progressLine>> {
    const out: Array<z.infer<typeof progressLine>> = [];
    let text = "";
    try {
      text = readFileSync(this.progress, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    for (const raw of text.split("\n")) {
      try {
        out.push(progressLine.parse(JSON.parse(raw)));
      } catch {
        // the empty last line, or one cut off by a crash
      }
    }
    return out;
  }

  begin(uuid: string, was: string | undefined): void {
    this.line({ uuid, started: true, was });
  }

  add(uuid: string, code?: string, is?: string): void {
    this.line({ uuid, code, is });
  }

  private line(l: z.infer<typeof progressLine>): void {
    // A line cut off before it must not swallow this one.
    appendFileSync(this.progress, `\n${JSON.stringify(l)}\n`);
  }
}
