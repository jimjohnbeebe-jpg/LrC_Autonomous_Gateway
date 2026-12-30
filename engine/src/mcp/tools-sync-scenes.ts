// lr_sync_scenes (GitHub issue #401, second part): the look of each scene's edited photo onto the rest of its scene, or, where
// the light goes one way through the scene and its first and last photo are edited, a look that goes smoothly from one to the other.
// Two calls: with scene_id it plans and writes nothing; with the plan's plan_id it writes, photo by photo as lr_sync_series does
// (sync\target.ts: a snapshot first, one History step, read back), stops at the call budget and goes on with the next call, also
// after a restart (scene-plan-file.ts). A photo locked against AI edits is refused by the plugin (issue #403).

import { randomUUID } from "node:crypto";
import { CALL_BUDGET_MS } from "../library/index.js";
import { differingFromStored, type CanonicalSettings } from "../params/index.js";
import { roundForSlider, folderOf } from "../session/index.js";
import { MASK_GROUPS, applyMask, blend, jumpsOf, syncAll, type MaskGroup, type Skip, type SyncRun } from "../sync/index.js";
import { callCancelled, type Budget } from "./call-context.js";
import { ToolError, toToolError } from "./errors.js";
import { driftOf, keyOf } from "./scene-pick.js";
import { PlanFile, type PlannedScene, type ScenePlan } from "./scene-plan-file.js";
import { even, ramp } from "./scene-ramp.js";
import { changedSince, fingerprint, nowThat, readRaw, verdict } from "./scene-targets.js";
import type { Frame, Scene } from "./scenes.js";
import { keptScenes } from "./tools-scenes.js";
import { MIN_LONG_EDGE, PREVIEW_QUALITY, renderRequest, run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type SceneChoice = { scene: number; source?: string | undefined; ramp_to?: string | undefined };
export type SyncScenesArgs = {
  scene_id?: string | undefined;
  scenes?: SceneChoice[] | undefined;
  one_scene?: boolean | undefined;
  parameter_mask?: MaskGroup[] | undefined;
  match_exposure?: boolean | undefined;
  edited_photos?: "skip" | "replace" | undefined;
  include_rejected?: boolean | undefined;
  plan_id?: string | undefined;
  retry_failed?: boolean | undefined;
};
type Source = PlannedScene["from"];

const LISTED = 20;
const brief = (f: { uuid: string; filename: string | null }) => ({ uuid: f.uuid, filename: f.filename });

/** The first and last capture time of `scenes`. */
function spanOf(scenes: readonly Scene[]): [number, number] {
  const seconds = scenes.flatMap((s) => s.frames.map((f) => f.seconds));
  return [seconds.reduce((a, b) => Math.min(a, b)), seconds.reduce((a, b) => Math.max(a, b))];
}

function frameOf(scene: Scene, n: number, uuid: string): Frame {
  const f = scene.frames.find((x) => x.uuid === uuid);
  if (!f) throw new ToolError("INVALID_ARGUMENTS", `Photo ${uuid} is not in scene ${n}. lr_segment_scenes with \`show\` ${n} lists its photos. Nothing was written.`, false);
  return f;
}

/** The edited photo, or the two, that a scene gets its look from; or why it has none yet. */
function sourcesOf(scene: Scene, choice: SceneChoice, edited: ReadonlySet<string>): { from: Frame; to: Frame | null } | { why: string } {
  const drift = driftOf(scene);
  if (choice.source !== undefined) return { from: frameOf(scene, choice.scene, choice.source), to: choice.ramp_to !== undefined ? frameOf(scene, choice.scene, choice.ramp_to) : null };
  if (drift && edited.has(drift.first.uuid) && edited.has(drift.last.uuid)) return { from: drift.first, to: drift.last };
  const key = keyOf(scene).frame;
  if (edited.has(key.uuid)) return { from: key, to: null };
  const others = scene.frames.filter((f) => edited.has(f.uuid));
  if (others.length === 1) return { from: others[0] as Frame, to: null };
  return { why: others.length === 0 ? "No photo of this scene is edited yet." : `${others.length} photos of this scene are edited, its key photo is not: name the one to copy as \`source\`.` };
}

async function readSource(ctx: ToolContext, f: Pick<Frame, "uuid" | "filename">): Promise<Source> {
  const { settings, pipeline } = ctx.deps.map.fromSdk((await ctx.deps.client.request("get_settings", { photo_uuid: f.uuid })).settings);
  return { uuid: f.uuid, filename: f.filename, pipeline, settings };
}

/** The two looks of a scene, the parameter mask applied; the same one twice without a ramp. */
function looks(s: Pick<PlannedScene, "from" | "to">, mask: readonly MaskGroup[]): [CanonicalSettings, CanonicalSettings] {
  const a = applyMask(s.from.settings, mask).copied;
  return [a, s.to ? applyMask(s.to.settings, mask).copied : a];
}

const nothingWritten = (code: string, message: string): ToolError => new ToolError(code, `${message} Nothing was written.`, false);

async function planScenes(ctx: ToolContext, args: SyncScenesArgs, logDir: string): Promise<ToolOutput> {
  const all = keptScenes(ctx, args.scene_id as string, args.one_scene);
  const choices = args.scenes ?? all.map((_, i): SceneChoice => ({ scene: i + 1 }));
  const wrong = choices.find((c) => !all[c.scene - 1]);
  if (wrong) throw nothingWritten("INVALID_ARGUMENTS", `There is no scene ${wrong.scene}: there are ${all.length}.`);
  const mask = args.parameter_mask ?? [...MASK_GROUPS];
  const match = args.match_exposure !== false && mask.includes("basic_tone");
  const scope = choices.map((c) => all[c.scene - 1] as Scene);
  // Read again: the scenes were cut before the user edited.
  const edited = await nowThat(ctx, spanOf(scope), { edited: true });
  const out = args.include_rejected ? new Set<string>() : await nowThat(ctx, spanOf(scope), { flag: "reject" });
  const waiting: Array<Record<string, unknown>> = [];
  const listed: Array<Record<string, unknown>> = [];
  const scenes: PlannedScene[] = [];
  for (const choice of choices) {
    const scene = all[choice.scene - 1] as Scene;
    const drift = driftOf(scene);
    const chosen = sourcesOf(scene, choice, edited);
    if ("why" in chosen) {
      waiting.push({ scene: choice.scene, photos: scene.frames.length, why: chosen.why, edit: drift ? [brief(drift.first), brief(drift.last)] : [brief(keyOf(scene).frame)] });
      continue;
    }
    const [from, to] = chosen.to && scene.frames.indexOf(chosen.to) < scene.frames.indexOf(chosen.from) ? [chosen.to, chosen.from] : [chosen.from, chosen.to];
    const [a, b] = [await readSource(ctx, from), to ? await readSource(ctx, to) : null];
    if (b && b.pipeline !== a.pipeline) throw nothingWritten("WRONG_PIPELINE", `In scene ${choice.scene}, one of the two edited photos is a raw and the other is not, so there is no way between their white balances.`);
    const planned = to ? ramp(scene.frames, from, to) : even(scene.frames, from);
    const rejected = planned.filter((p) => out.has(p.uuid));
    const already = args.edited_photos === "replace" ? [] : planned.filter((p) => edited.has(p.uuid) && !rejected.includes(p));
    const photos = planned.filter((p) => !rejected.includes(p) && !already.includes(p)).map((p) => (match ? p : { uuid: p.uuid, filename: p.filename, w: p.w, ev: 0 }));
    const jumps = b ? jumpsOf(...looks({ from: a, to: b }, mask)) : [];
    const evs = photos.map((p) => p.ev);
    const checked = photos.filter((p) => "check" in p && p.check).length;
    const far = photos.filter((p) => "far" in p && p.far);
    listed.push({
      scene: choice.scene, look: b ? "ramp" : "copy", source: brief(a), ...(b ? { ramp_to: brief(b) } : {}), photos: photos.length,
      ...(match && evs.length > 0 ? { exposure_shift: { least: Math.min(...evs), most: Math.max(...evs) } } : {}),
      ...(checked > 0 ? { shift_checked_on_render: checked } : {}),
      ...(already.length > 0 ? { already_edited: already.length } : {}),
      ...(rejected.length > 0 ? { rejected: rejected.length } : {}),
      ...(far.length > 0 ? { exposure_far_off: { count: far.length, photos: far.slice(0, LISTED).map(brief) } } : {}),
      ...(jumps.length > 0 ? { changes_at_once: jumps } : {}),
      ...(drift && !b ? { light_drifts: { ev: drift.ev, edit: [brief(drift.first), brief(drift.last)] } } : {}),
    });
    if (photos.length > 0) scenes.push({ scene: choice.scene, span: spanOf([scene]), from: a, to: b, photos });
  }
  const total = scenes.reduce((n, s) => n + s.photos.length, 0);
  const head = { ok: true, written: 0, photos: total, parameter_mask: mask, match_exposure: match, scenes: listed, ...(waiting.length > 0 ? { waiting } : {}) };
  if (total === 0) return { json: { ...head, next: "Nothing to write yet: edit the photos listed under `waiting`, then call again with the same scene_id." }, log: { photos: 0, waiting: waiting.length } };
  const id = randomUUID();
  const plan: ScenePlan = { version: 1, id, made: (ctx.deps.now?.() ?? new Date()).toISOString(), catalog: ctx.deps.client.hello()?.catalog_path ?? null, parameter_mask: mask, skip_edited: args.edited_photos !== "replace", skip_rejected: args.include_rejected !== true, scenes };
  new PlanFile(logDir, id).save(plan);
  const next = `Nothing is written yet. Show the user this plan and, on their yes, call lr_sync_scenes with plan_id "${id}" alone.`;
  return { json: { ...head, plan_id: id, next }, log: { plan_id: id, scenes: listed, waiting: waiting.length, photos: total } };
}

/** The photos the user edited must still look as planned: else the rest of the scene would get another look than theirs. */
async function checkSources(ctx: ToolContext, s: PlannedScene): Promise<void> {
  for (const source of s.to ? [s.from, s.to] : [s.from]) {
    const differing = differingFromStored(source.settings, (await readSource(ctx, source)).settings);
    if (differing.length === 0) continue;
    throw new ToolError("SOURCE_CHANGED", `${source.filename ?? source.uuid}, whose look scene ${s.scene} gets, was changed after the plan (${differing.slice(0, 8).join(", ")}). Make a new plan with lr_sync_scenes and the scene_id; photos written so far keep their look and count as edited.`, false, { scene: s.scene, differing });
  }
}

/** `luma`: the edited photo's mean luma, null when no shift is checked against it. */
function runsOf(ctx: ToolContext, plan: ScenePlan, s: PlannedScene, luma: number | null): (uuid: string) => SyncRun {
  const { client, map } = ctx.deps;
  const photos = new Map(s.photos.map((p) => [p.uuid, p]));
  const [a, b] = looks(s, plan.parameter_mask);
  const spec = map.spec("exposure");
  const limits = spec?.kind === "number" ? spec : { min: -5, max: 5 };
  return (uuid) => {
    const p = photos.get(uuid) as PlannedScene["photos"][number];
    const copied = blend(a, b, p.w);
    const exposure = copied["exposure"];
    if (typeof exposure === "number") copied["exposure"] = roundForSlider("exposure", Math.min(limits.max, Math.max(limits.min, exposure + p.ev)));
    const shifted = p.check && luma !== null && typeof exposure === "number" ? { shifted: { plain: exposure, luma } } : {};
    return { deps: { client, map, render: (r) => renderRequest(ctx, r), logDir: "" }, short: plan.id.slice(0, 4), copied, sourcePipeline: s.from.pipeline, goal: null, masks: null, longEdge: MIN_LONG_EDGE, quality: PREVIEW_QUALITY, ...shifted };
  };
}

async function writeScenes(ctx: ToolContext, args: SyncScenesArgs, logDir: string, budget: Budget): Promise<ToolOutput> {
  const file = new PlanFile(logDir, args.plan_id as string);
  const plan = file.load();
  const open = ctx.deps.client.hello()?.catalog_path;
  if (plan.catalog !== null && open !== undefined && open.toLowerCase() !== plan.catalog.toLowerCase()) throw nothingWritten("WRONG_CATALOG", `This plan was made in ${plan.catalog}, and the catalog open in Lightroom is ${open}.`);
  const start = budget.now();
  const before = file.tried();
  const isLeft = (tried: ReadonlyMap<string, string | undefined>, uuid: string, retry: boolean): boolean => !tried.has(uuid) || (retry && tried.get(uuid) !== undefined);
  let written = 0;
  let held = 0;
  const skipped: Skip[] = [];
  const attempts = file.attempts();
  const over = (): boolean => budget.now() - start > budget.ms;
  const stopped = (err: unknown): never => {
    const e = toToolError(err);
    throw new ToolError(e.code, `${e.message} The plan is kept: call again with plan_id "${plan.id}" to go on.`, e.recoverable, { ...(typeof e.details === "object" ? e.details : {}), plan_id: plan.id, written });
  };
  let begun = false;
  for (const s of plan.scenes) {
    const uuids = s.photos.map((p) => p.uuid).filter((u) => isLeft(before, u, args.retry_failed === true));
    if (uuids.length === 0) continue;
    if (callCancelled() || (begun && over())) break;
    begun = true;
    await checkSources(ctx, s);
    const checked = s.photos.some((p) => p.check && uuids.includes(p.uuid));
    const luma = checked ? (await renderRequest(ctx, { longEdge: MIN_LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: s.from.uuid }).catch(stopped)).metrics.luma_mean : null;
    const runOf = runsOf(ctx, plan, s, luma);
    const changed = await changedSince(ctx, plan, s, attempts);
    // One at a time, so that each is in the progress file before the next one starts.
    for (const [i, uuid] of uuids.entries()) {
      if (callCancelled() || (i > 0 && over())) break;
      const raw = await readRaw(ctx, uuid).catch(stopped);
      const run = { ...runOf(uuid), keepSnapshot: attempts.has(uuid) };
      const now = changed(uuid) ?? verdict(attempts.get(uuid), raw, run);
      if (now === "done") file.add(uuid);
      else if (now !== "write") {
        skipped.push({ uuid, filename: s.photos.find((p) => p.uuid === uuid)?.filename ?? null, ...now });
        file.add(uuid, now.code);
      } else {
        // Asked again: the reads above can take a while, and nothing may be written once the user has cancelled.
        if (callCancelled()) break;
        file.begin(uuid, raw === null ? undefined : fingerprint(raw));
        const failures = skipped.length;
        const { results } = await syncAll(run, [uuid], skipped, budget, start).catch(stopped);
        written += results.length;
        held += results.filter((r) => r.exposure !== null).length;
        const failure = skipped[failures];
        const left = failure ? await readRaw(ctx, uuid).catch(() => null) : null;
        file.add(uuid, failure?.code, left === null ? undefined : fingerprint(left));
      }
    }
  }
  const tried = file.tried();
  const every = plan.scenes.flatMap((s) => s.photos.map((p) => p.uuid));
  const left = every.filter((u) => !tried.has(u)).length;
  const failed = every.filter((u) => tried.get(u) !== undefined);
  const codes = new Map(skipped.map((s) => [s.uuid, s]));
  const json = {
    ok: true, plan_id: plan.id, complete: left === 0, written, photos: every.length, done: every.length - left - failed.length, left,
    ...(held > 0 ? { shift_held_back: held } : {}),
    ...(failed.length > 0 ? { failed: { count: failed.length, photos: failed.slice(0, LISTED).map((uuid) => ({ uuid, filename: codes.get(uuid)?.filename ?? null, code: tried.get(uuid), ...(codes.has(uuid) ? { reason: codes.get(uuid)?.reason } : {}) })) } } : {}),
    undo: `Each photo has the snapshot "AVG pre-sync ${plan.id.slice(0, 4)}" from before: lr_apply_snapshot, or Lightroom's Snapshots panel, puts it back.`,
    next: left > 0 ? `${every.length - left} of ${every.length} photos are through. Call again with the same plan_id to go on, and tell the user how far it is.` : `Done. Show the user the result with lr_get_contact_sheet${failed.length > 0 ? "; retry_failed true tries the failed ones again" : ""}.`,
  };
  return { json, log: { plan_id: plan.id, written, held, left, failed: failed.length, skipped } };
}

const clock = (): Budget => ({ now: () => performance.now(), ms: CALL_BUDGET_MS });

export function syncScenes(ctx: ToolContext, args: SyncScenesArgs, budget: Budget = clock()): Promise<ToolOutput> {
  return run(ctx, "lr_sync_scenes", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_sync_scenes", async () => {
      await ctx.deps.settings?.read();
      const logDir = folderOf(ctx.deps.sessionLogDir as string | (() => string)); // sessionTools() refuses an engine without it
      return args.plan_id !== undefined ? writeScenes(ctx, args, logDir, budget) : planScenes(ctx, args, logDir);
    });
  });
}
