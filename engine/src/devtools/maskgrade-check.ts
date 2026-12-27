// `npm run maskgrade:check` (GitHub issue #349): color grading inside a mask in Lightroom. The steps; the command
// line (maskgrade-check-cli.ts) imports the raw copy and connects. Nothing is asked: masks, values and renders are
// read back and measured. Report: docs\reports\phase11\MASK-GRADE-349.md.

import sharp from "sharp";
import type { BridgeClient } from "../bridge/index.js";
import type { Tools } from "../mcp/index.js";
import { GRADE_PARAMS, MASK_TABLE_KEY, gradeValues, gradingOf, type Grading } from "../params/index.js";
import { PreviewService } from "../preview/index.js";
import { call, step, type Json, type Step } from "./library-check.js";
import { changed } from "./sdk16-dump.js";

/** All 14 values, none at what a fresh mask holds (0; Blending 50). */
export const GRADE: Grading = {
  shadows: { hue: 220, sat: 45, lum: -8 },
  midtones: { hue: 30, sat: 40, lum: 8 },
  highlights: { hue: 300, sat: 45, lum: 6 },
  global: { hue: 120, sat: 35, lum: 5 },
  blending: 70,
  balance: 20,
};
const SECOND: Grading = { midtones: { hue: 200, sat: 60 } };
/** The sessions lift the clipping limits (as review-check.ts does): the raw starts at 0.99 % clipped blacks, and runs 1 and 2 lost mask B to the 1 % limit. */
const B_GRADE: Grading = { global: { hue: 40, sat: 10, lum: 20 } };
const wheel = (hue: number, sat: number, lum: number) => ({ hue, sat, lum });
const EDGES: Array<[string, Grading]> = [
  ["upper ends", { shadows: wheel(360, 100, 100), midtones: wheel(360, 100, 100), highlights: wheel(360, 100, 100), global: wheel(360, 100, 100), blending: 100, balance: 100 }],
  ["lower ends", { shadows: wheel(0, 0, -100), midtones: wheel(0, 0, -100), highlights: wheel(0, 0, -100), global: wheel(0, 0, -100), blending: 0, balance: -100 }],
];
/** Mask A: full over the top fifth, gone at the middle. Mask B: the bottom. Both in the preview's frame. */
const TOP = { zero: { x: 0.5, y: 0.5 }, full: { x: 0.5, y: 0.2 } };
const BOTTOM = { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.9 } };

export type CheckDeps = { client: BridgeClient; tools: Tools; uuid: string; say: (l: string) => void; steps: Step[]; save: (name: string, jpeg: Buffer) => void };

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Whether `got` holds every value of `want` within 0.5 (the plugin's tolerance). */
const holds = (got: Grading | undefined, want: Grading): boolean => {
  const have = gradeValues(got ?? {});
  return Object.entries(gradeValues(want)).every(([p, v]) => Math.abs((have[p] ?? Number.NaN) - v) <= 0.5);
};

/** Mean absolute RGB difference of two renders of one size, over the rows from `top` to `bottom` (0-1). */
export async function bandDiff(a: Buffer, b: Buffer, top: number, bottom: number): Promise<number> {
  const read = (j: Buffer) => sharp(j).removeAlpha().resize(200, 200, { fit: "fill" }).raw().toBuffer();
  const [x, y] = await Promise.all([read(a), read(b)]);
  const [from, to] = [Math.round(top * 200) * 600, Math.round(bottom * 200) * 600];
  let sum = 0;
  for (let i = from; i < to; i++) sum += Math.abs((x[i] as number) - (y[i] as number));
  return sum / (to - from);
}

export async function runMaskGrade(d: CheckDeps): Promise<void> {
  const { client, tools, uuid } = d;
  const log = { tools, say: d.say, steps: d.steps };
  const previews = new PreviewService(client);
  const table = async (): Promise<Json[]> => ((await client.request("get_settings", { photo_uuid: uuid })).settings[MASK_TABLE_KEY] as Json[] | undefined) ?? [];
  const entry = async (id: string): Promise<Json> => (await table()).find((e) => e["CorrectionID"] === id) ?? {};
  const render = async (name: string): Promise<Buffer> => {
    const r = await previews.render({ longEdge: 1024, quality: 90, targetUuid: uuid });
    d.save(name, r.jpeg);
    return r.jpeg;
  };
  let session = "";
  const begin = async (): Promise<Json> => {
    await client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const j = await call(tools, "lr_begin_session", { max_passes: 8, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    session = String(j["session_id"] ?? "");
    return j;
  };
  const pass = (name: string, args: Json) => call(tools, name, { session_id: session, rationale: "maskgrade:check", return_image: "none", ...args });
  const live = async (id: string): Promise<Grading | undefined> => ((await call(tools, "lr_list_masks", { session_id: session, live_mask_id: id }))["live"] as { grading?: Grading } | undefined)?.grading;
  const end = (outcome: string) => call(tools, "lr_end_session", { session_id: session, outcome });
  let a = "";
  let b = "";
  let bEntry: Json = {};

  await step(log, "two gradient masks, B made with a grade", async () => {
    const begun = await begin();
    const one = await pass("lr_create_mask", { kind: "linear", name: "AVG grade A", geometry: TOP });
    const two = await pass("lr_create_mask", { kind: "linear", name: "AVG grade B", geometry: BOTTOM, grading: B_GRADE });
    a = String((one["mask"] as Json | undefined)?.["id"] ?? "");
    b = String((two["mask"] as Json | undefined)?.["id"] ?? "");
    const read = (two["controller"] as { grading?: Grading } | undefined)?.grading;
    bEntry = await entry(b);
    return { checks: { "both masks made": a !== "" && b !== "", "lr_create_mask read B's grade back": holds(read, B_GRADE) }, detail: { begun, one, two } };
  });

  await step(log, "getRange of the 14 names", async () => {
    // Recorded, not judged: the plugin reads them with no mask chosen, so Lightroom may give none.
    const j = await client.request("get_develop_range", { photo_uuid: uuid, params: GRADE_PARAMS.map((name) => ({ name, candidates: [name] })) }, { timeoutMs: 60_000 });
    return { checks: {}, detail: j };
  });

  await step(log, "grade mask A with all 14 values", async () => {
    const bLive = await live(b);
    const aBefore = await entry(a);
    const before = await render("before.jpg");
    const j = await pass("lr_edit_mask", { mask_id: a, grading: GRADE });
    const aAfter = await entry(a);
    const after = await render("after.jpg");
    const [inside, outside] = [await bandDiff(before, after, 0, 0.2), await bandDiff(before, after, 0.55, 1)];
    const read = (j["controller"] as { grading?: Grading } | undefined)?.grading;
    const bAfter = await live(b);
    return {
      checks: {
        "the answer's read-back holds all 14": holds(read, GRADE),
        "the pass was not undone": j["undone"] === undefined,
        "lr_list_masks shows them": holds(await live(a), GRADE),
        "mask B's values unchanged": same(bAfter, bLive) && bLive !== undefined,
        "mask B's table entry unchanged": same(await entry(b), bEntry),
        "the render changed inside mask A": inside > 2,
        "the render did not change outside it": outside < 1,
      },
      detail: { answer: j, render_diff: { inside, outside }, table_fields_changed: changed(aBefore, aAfter), a_entry: aAfter, b_live: bLive },
    };
  });

  await step(log, "a table write after the grade keeps it", async () => {
    // lr_edit_mask sliders write the whole mask table back.
    const j = await pass("lr_edit_mask", { mask_id: a, sliders: { "local.exposure": 0.3 } });
    return {
      checks: { "the slider edit was written": j["code"] === undefined && j["undone"] === undefined, "A still holds its grade": holds(await live(a), GRADE), "B still holds its grade": holds(await live(b), B_GRADE) },
      detail: { answer: j, a_entry: await entry(a), b_entry: await entry(b) },
    };
  });

  await step(log, "accept, then a second grade and a step, reverted", async () => {
    await end("accept");
    await begin();
    const edit = await pass("lr_edit_mask", { mask_id: a, grading: SECOND });
    const stepped = await pass("lr_step", { settings: { exposure: 0.2 } });
    const reverted = await end("revert");
    await begin();
    const back = await live(a);
    return {
      checks: { "the second grade was written": holds((edit["controller"] as { grading?: Grading } | undefined)?.grading, SECOND), "the step was taken": stepped["code"] === undefined, "revert put the first grade back": holds(back, GRADE), "B still holds its grade": holds(await live(b), B_GRADE) },
      detail: { edit, stepped, reverted, back },
    };
  });

  await step(log, "the values at each end of the ranges", async () => {
    await end("accept");
    await client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const seen: Json = {};
    const checks: Record<string, boolean> = {};
    for (const [name, g] of EDGES) {
      // The bridge command directly: no session, so no clipping guardrail takes the extreme values back.
      const r = await client.request("mask_controller", { target_uuid: uuid, mask_id: a, values: gradeValues(g), read: GRADE_PARAMS }, { timeoutMs: 60_000 }).catch((err: unknown) => String(err));
      checks[`${name} are kept`] = typeof r !== "string" && holds(gradingOf(r.after), g);
      seen[name] = r;
    }
    return { checks, detail: seen };
  });
}
