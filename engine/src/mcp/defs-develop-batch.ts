// The MCP definitions of GitHub issue #309's Develop tools over many photos: lr_summarize_develop_settings
// (tools-develop-summary.ts), lr_create_mask_batch (tools-mask-batch.ts) and, for one photo, lr_compare_edits
// (tools-compare-edits.ts). Upstream's names: summarize_develop_settings, create_mask_batch and compare_edits [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/tool-contracts.ts].

import { z } from "zod";
import { AI_KINDS, LOCAL_PARAMS, isAiKind, type AiKind } from "../params/index.js";
import { TIMED, type ToolDef } from "./defs-shared.js";
import { sdkSettings, uuid } from "./defs-develop.js";
import { MAX_VARIANTS, compareEdits } from "./tools-compare-edits.js";
import { DEFAULT_MIN_RATING, MAX_SUMMARY, summarizeDevelop } from "./tools-develop-summary.js";
import { createMaskBatch } from "./tools-mask-batch.js";

const uuids = (max: number) =>
  z
    .array(z.string().min(1))
    .min(1)
    .max(max)
    .refine((list) => new Set(list).size === list.length, "uuids must differ")
    .describe(`the photos' uuids, 1-${max} (from lr_search_photos or lr_get_selected_photos)`);

const summaryArgs = z
  .object({
    uuids: uuids(MAX_SUMMARY).optional(),
    min_rating: z.number().int().min(1).max(5).optional().describe(`without uuids: the photos of the whole catalog rated at least this many stars (default ${DEFAULT_MIN_RATING})`),
    rating: z.number().int().min(1).max(5).optional().describe("without uuids: the photos of the whole catalog with exactly this many stars"),
    virtual_copies: z.boolean().optional().describe("false leaves out virtual copies, for example those of a comparison (default true)"),
    max_photos: z.number().int().min(1).max(MAX_SUMMARY).optional().describe(`read at most this many (default ${MAX_SUMMARY})`),
  })
  .refine((a) => [a.uuids, a.min_rating, a.rating].filter((v) => v !== undefined).length < 2, "give one of uuids, min_rating and rating");

/** The AI kinds that need no point on the photo: one person's kinds do (lr_create_mask). */
const BATCH_KINDS = Object.keys(AI_KINDS).filter((k): k is AiKind => isAiKind(k) && !AI_KINDS[k].point) as [AiKind, ...AiKind[]];
const batchArgs = z.object({
  uuids: uuids(100),
  kind: z.enum(BATCH_KINDS).describe("what Lightroom's AI finds, as in lr_create_mask; landscape_*: one category; people_*: that part of every person in the photo"),
  name: z.string().min(1).max(60).optional().describe('the name the Masks panel shows (default "AVG <kind>")'),
  sliders: z
    .record(z.string(), z.number())
    .refine((s) => Object.keys(s).length > 0, "sliders must name at least one slider")
    .describe(`the mask's local sliders -> the value to SET, in the Masking panel's units: ${[...LOCAL_PARAMS].map(([k, p]) => `${k} ${p.min}..${p.max}${p.since ? ` (Lightroom Classic ${p.since} or later)` : ""}`).join(", ")}`),
});

const compareArgs = z.object({
  uuid,
  variants: z
    .array(z.object({ label: z.string().trim().min(1).max(40).describe("a short name, shown above its cell"), settings: sdkSettings }))
    .min(1)
    .max(MAX_VARIANTS)
    .refine((list) => new Set(list.map((v) => v.label.toLowerCase())).size === list.length, "the variants' labels must differ")
    .describe(`1-${MAX_VARIANTS} edits to compare, each from the photo as it is now; settings as in lr_set_develop_settings`),
  reference_path: z.string().min(1).optional().describe("full path of a JPEG on this computer to show beside them (the look the user wants); only read"),
});

export const DEVELOP_BATCH_DEFS: ToolDef[] = [
  {
    name: "lr_compare_edits",
    groups: ["culling", "develop"],
    title: "Compare edits of one photo",
    description:
      "Show one photo as it is now beside 1-4 other versions of its Develop settings, and beside a reference JPEG if you give one, in one image with " +
      "numbered, labelled cells, so the user can choose before anything is changed. The photo is only read: each variant is written on a temporary virtual copy " +
      "\"AVG compare …\", rendered, and the copies are removed from the catalog again before the call answers. Then apply the chosen settings with " +
      "lr_set_develop_settings or a session. If `left_behind` is in the result, tell the user first: it names each copy that could not be removed and what to do. " +
      "Each variant's `status`: compared (`cell`, `changed`, `metrics`; with a reference `reference_gap`, its value against the reference's, a report and no target), not_taken " +
      "(Lightroom did not take a setting), failed (`reason`) or not_compared (cancelled, or time was up). All settings are checked before the first copy; they are lr_set_develop_settings', black and white included. " +
      "Lightroom selects photos and shows the Library grid meanwhile, then its view is put back (`selection_restored`). Refused for a photo with an AI mask that has no result yet, below Lightroom " +
      "Classic 14.3, while a session is open, and on a photo a stopped session left open. A call still busy at 50 seconds returns `pending` with `next`.",
    schema: compareArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof compareArgs>) => compareEdits(ctx, a), args as z.infer<typeof compareArgs>),
  },
  {
    name: "lr_summarize_develop_settings",
    groups: ["develop"],
    title: "Summarize how photos were edited",
    description:
      "How the user's photos were edited: per camera, pipeline (raw or rendered) and ISO range, the median, min, max and count of each numeric Develop " +
      "setting by canonical name. Names photos by uuid, else takes those rated at least min_rating, or exactly `rating`, in the catalog. Use it to learn the user's usual " +
      "values before proposing a look; it describes past edits and is no target. `most_common` is the value `same` photos share, `capture_dates` how many days a group's photos are of. When many share one value and the group is `mostly_one_date`, that is probably one look synced over one shoot: say so, and do not call it the user's habit. A setting that is 0 on every photo of a group is left out. " +
      "`truncated` true: the numbers do not cover every photo (`matched`, `read`, and `note` says why): tell the user so. It stops reading after about " +
      "30 seconds. Photos it cannot read (an older process version, for example) are in `failed`. Changes nothing and works at any time.",
    schema: summaryArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(summarizeDevelop, args as z.infer<typeof summaryArgs>),
  },
  {
    name: "lr_create_mask_batch",
    groups: ["masks"],
    title: "Create the same AI mask on many photos",
    description:
      "Add one AI mask (the same kind, name and local sliders) to each photo named by uuid, computed by Lightroom for each. For one photo you are editing " +
      "use lr_create_mask in a session, which renders and measures; this tool shows no picture, so look at the results (lr_get_contact_sheet). " +
      "Agree the kind and values with the user first, best tried on one photo. Each photo's `status`: created (`mask`); nothing_found (Lightroom found none of it: the mask " +
      "was taken out again); not_taken (put back from the snapshot); failed (`reason`, which says if the mask may still be on the photo; then no further photo is started); or pending: Lightroom has not finished the mask when time " +
      "was up. Nothing more is written to a pending photo, no further photo is started, and other tools' writes to it are refused until Lightroom is done: tell " +
      "the user, and do not send that photo again. Each run adds a mask, so send a photo once. The photo's other masks stay. Each " +
      "photo has a `snapshot` from just before, which puts it back; `undo` says how. Not while a session is open, and a photo a stopped session left " +
      "open is refused. " +
      TIMED,
    schema: batchArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof batchArgs>) => createMaskBatch(ctx, a), args as z.infer<typeof batchArgs>),
  },
];
