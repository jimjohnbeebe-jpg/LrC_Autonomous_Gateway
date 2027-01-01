// Pass 0 on one photo (PRD 6.5): the intent's camera profile, set values (schema v3) and priors, plus a variant's priors on
// a copy (Variants mode, PRD 6.6 step 2), written as one History step (with tone_mode "auto", after Lightroom's Auto Tone:
// auto-tone.ts); then, when the session's
// clip_baseline is on (issue #130), the clipping baseline "until under" (guardrail.ts correct, n = 0)
// [handle: tests\session-begin.test.ts, tests\session-clip-baseline.test.ts (the master),
// tests\session-variants.test.ts "makes the copies, runs pass 0 on each …" (the copies), both
// against the Lightroom sim].

import type { GuardrailAction, PassEntry } from "../log/index.js";
import { deltaMetrics, summarize, type MetricsDelta } from "../metrics/index.js";
import { AUTO_TONE_PARAMS, isColourParam, priorsFor, setFor, type PriorSet } from "../intents/index.js";
import { CUSTOM_WHITE_BALANCE_PARAMS, GREY_PHOTO_REASON, canonicalValuesEqual, type CanonicalSettings, type CanonicalValue, type FromSdkResult, type ParamMap, type Pipeline } from "../params/index.js";
import { autoOwnsTones, autoTone, type AutoTone } from "./auto-tone.js";
import { correct } from "./guardrail.js";
import { historyName, render, write } from "./io.js";
import type { Change } from "./plan.js";
import { roundForSlider } from "./rules.js";
import { dropUnused, learnedPriors } from "./learned.js";
import type { LearnedPrior, Rendered, Session, SessionContext, Target } from "./types.js";

type Priors = Readonly<Record<string, unknown>>;

/** What pass 0 did, for its log entry and its result. */
export type Pass0 = {
  passStarted: string;
  original: Rendered;
  requested: Record<string, unknown>;
  applied: Change[];
  historyNames: string[];
  view: FromSdkResult;
  rendered: Rendered;
  actions: GuardrailAction[];
  delta: MetricsDelta;
  /** tone_mode "auto": what Lightroom's Auto Tone did before the write (auto-tone.ts); null otherwise. */
  auto: AutoTone | null;
  /** What of the look this photo did not get, and why; null for nothing. */
  left_out: string | null;
};

/**
 * Pass 0 on photo `t`, whose settings are `view`: render it as it is (or take `original`, a render
 * of the same settings), with tone_mode "auto" run Lightroom's Auto Tone, write the changes as one History step, then
 * the clipping baseline (with clip_baseline). The intent's profile, set values and priors are those of the photo's
 * pipeline (intent schema v2, v3), with `variant`'s priors on top on a copy; the session's `profile` (lr_begin_session's)
 * replaces the intent's.
 */
export async function pass0(ctx: SessionContext, s: Session, t: Target, view: FromSdkResult, variant: PriorSet | null, original: Rendered | null): Promise<Pass0> {
  const passStarted = ctx.now().toISOString();
  s.work = { target: t, pass: 0 };
  ctx.deps.hud?.stage(s, "pass0");
  if (original) t.last = original;
  const before = original ?? (await render(ctx, s, t, view));
  s.renders.keep(t.id, "original", before); // issue #407
  const tuned = s.toneMode === "auto" ? await autoTone(ctx, s, t, view) : null;
  const start = tuned && Object.keys(tuned.auto.changed).length > 0 ? tuned.view : view; // unchanged: no new render
  const { changes, requested, dropped_for_monochrome: dropped, learned_unused: unused } = planPass0(ctx.deps.map, s, t.pipeline, start.settings, variant, tuned !== null && autoOwnsTones(tuned.auto), t.grey);
  dropUnused(s, unused); // before the begin result and the log name them (Greptile, PR #493)
  const historyNames: string[] = [];
  let current = start;
  if (Object.keys(changes).length > 0) {
    const name = historyName(s, t, 0);
    current = await write(ctx, s, t, changes, name);
    historyNames.push(name);
  }
  const rendered = current === view ? before : await render(ctx, s, t, current);
  const corrected = await correct(ctx, s, t, 0, null, before.metrics, current, rendered, historyNames); // writes only with clip_baseline
  const applied = Object.entries(changes).map(([name, after]): Change => {
    const was = start.settings[name] ?? null;
    return { name, before: was, requested: after, after, delta: typeof was === "number" && typeof after === "number" ? roundForSlider(name, after - was) : null };
  });
  const delta = deltaMetrics(before.metrics, corrected.rendered.metrics);
  return { passStarted, original: before, requested, applied, historyNames, view: corrected.view, rendered: corrected.rendered, actions: corrected.actions, delta, auto: tuned?.auto ?? null, left_out: leftOut(dropped, t.grey) };
}

/** The clipping baseline's own changes, said in the begin result: a model read pass0_applied alone and called them unexplained [reported by the certification run with OpenCode, 2027-01-01]. */
export function baselineNote(actions: readonly GuardrailAction[]): { baseline_note?: string } {
  const moved = new Set(actions.flatMap((a) => (a.kind === "corrected" ? Object.keys(a.changes) : [])));
  return moved.size === 0 ? {} : { baseline_note: `Besides pass0_applied, the clipping guard (clip_baseline) changed ${[...moved].join(", ")} at the start: see guardrail_actions, and say so to the user.` };
}

/** Said in the begin result (`look_left_out`) and in pass 0's log entry. */
function leftOut(names: readonly string[], grey: boolean): string | null {
  if (names.length === 0) return null;
  return `Not applied from the look: ${[...new Set(names)].join(", ")} (${grey ? GREY_PHOTO_REASON : "a monochrome profile drops the colour sliders"}).`;
}

/**
 * What pass 0 writes on a photo of `pipeline` with these settings (pass0; session\dry-run.ts shows it, issue #161).
 * `skipped_for_auto`: the look's values Lightroom's Auto Tone took over (tone_mode "auto").
 */
export type Pass0Plan = { requested: Record<string, unknown>; changes: Record<string, CanonicalValue>; dropped_for_monochrome: string[]; skipped_for_auto?: string[]; /** The learned preferences (learned.ts) this photo does not start from: their slider is Auto Tone's here, or dropped with the colour sliders. */ learned_unused: string[] };

/**
 * `autoTones`: Auto Tone set the tones, so the look's set values and priors for AUTO_TONE_PARAMS are left out.
 * `grey`: a one-channel photo takes the look's tones; its profile, white balance, colour sliders and (while it is not black
 * and white) B&W mixer are left out and named in `dropped_for_monochrome`.
 */
export function planPass0(map: ParamMap, s: Pick<Session, "intent" | "profile"> & { learned?: readonly LearnedPrior[] | undefined }, pipeline: Pipeline, settings: CanonicalSettings, variant: PriorSet | null, autoTones = false, grey = false): Pass0Plan {
  const intent = s.intent.intent;
  const wanted = s.profile ?? intent.profile?.[pipeline];
  const profile = grey ? undefined : wanted;
  // A monochrome profile drops the colour sliders: their priors are left out, also when `profile`
  // replaces a colour one (Greptile, PR #120; the loader checks only an intent's own profile).
  const mono = grey || (profile !== undefined && map.cameraProfiles().monochrome(profile));
  const notOnGrey = (name: string): boolean => grey && (CUSTOM_WHITE_BALANCE_PARAMS.includes(name) || (name.startsWith("bw.") && !(name in settings)));
  // The user's learned offsets (learned.ts) go on top of the look's priors, a variant's on top of both: numbers add up.
  const combined = combinedPriors(combinedPriors(priorsFor(intent, pipeline), learnedPriors(s), map), variant ? priorsFor(variant, pipeline) : {}, map);
  const allSet = setFor(intent, pipeline);
  const dropMono = (values: Priors): Record<string, unknown> => Object.fromEntries(Object.entries(values).filter(([name]) => !(mono && isColourParam(name)) && !notOnGrey(name)));
  const priors = dropMono(combined);
  const set = dropMono(allSet);
  const skipped = autoTones ? [...new Set([...Object.keys(priors), ...Object.keys(set)])].filter((name) => AUTO_TONE_PARAMS.includes(name)) : [];
  for (const name of skipped) {
    delete priors[name];
    delete set[name];
  }
  // A prior (a variant's, on a look) is added on top of the set value, not the photo's old one.
  const fromSet = setChanges(set, settings, map, pipeline);
  const changes = { ...fromSet, ...pass0Changes(profile, priors, { ...settings, ...fromSet }, map, pipeline) };
  const dropped = [...(grey && wanted !== undefined ? ["camera_profile"] : []), ...Object.keys(combined), ...Object.keys(allSet)].filter((name) => !(name in priors) && !(name in set) && !skipped.includes(name));
  const requested = { ...(profile ? { camera_profile: profile } : {}), ...set, ...priors };
  const learned_unused = Object.keys(learnedPriors(s)).filter((name) => !(name in priors));
  return { requested, changes, dropped_for_monochrome: dropped, ...(autoTones ? { skipped_for_auto: skipped } : {}), learned_unused };
}

/** Pass 0's log entry for photo `t`. */
export function pass0Entry(s: Session, t: Target, beforeView: FromSdkResult, p: Pass0, durationMs: number): PassEntry {
  const variant = t.id === "master" ? "" : ` + variant ${t.id} (${t.label ?? "?"}) priors`;
  const auto = p.auto ? `Lightroom Auto Tone first (tone_mode auto: ${p.auto.status}, its own History step), then ` : "";
  return {
    n: 0,
    kind: "pass0",
    target: t.id,
    started: p.passStarted,
    duration_ms: durationMs,
    history_names: p.historyNames,
    rationale: `engine: ${auto}camera profile, lens corrections and intent priors${variant}${s.clipBaseline ? ", then the clipping baseline (PRD 6.5)" : "; no clipping baseline (clip_baseline off, issue #130)"}`,
    requested: p.requested,
    changes: p.applied,
    clamped: [],
    refused: [],
    unchanged: [],
    settings_before: beforeView.settings,
    settings_after: p.view.settings,
    metrics_before: summarize(p.original.metrics),
    metrics_after: summarize(p.rendered.metrics),
    delta_metrics: p.delta,
    preview_hash: p.rendered.hash,
    preview_source: "export",
    guardrail_actions: p.actions,
    ...(p.left_out ? { warnings: [p.left_out] } : {}),
    converged_by_metrics: false,
  };
}

/**
 * The intent's priors with a variant's on top (PRD 6.6 step 2: "pass 0 plus the intent's
 * per-variant prior"): a number in both is added up, as both are offsets; otherwise the variant's
 * value replaces the intent's [inference: the plan for PHASE4_PLAN row 7, approved by Jim 2026-09-27].
 */
export function combinedPriors(base: Priors, extra: Priors, map: ParamMap): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [name, value] of Object.entries(extra)) {
    const was = out[name];
    out[name] = map.spec(name)?.kind === "number" && typeof was === "number" && typeof value === "number" ? was + value : value;
  }
  return out;
}

/** A v3 intent's `set` values as pass 0 writes them: as given, numbers rounded and clamped to the range (the loader refuses a name in both set and priors). */
function setChanges(set: Priors, current: CanonicalSettings, map: ParamMap, pipeline: Pipeline): Record<string, CanonicalValue> {
  const out: Record<string, CanonicalValue> = {};
  for (const [name, value] of Object.entries(set)) {
    const spec = map.spec(name, pipeline);
    const after = spec?.kind === "number" && typeof value === "number" ? roundForSlider(name, Math.min(spec.max, Math.max(spec.min, value))) : (value as CanonicalValue);
    if (!canonicalValuesEqual(current[name], after)) out[name] = after;
  }
  return out;
}

/** Pass 0's settings: the camera profile, and the priors (numbers added to the photo's values, within range). */
function pass0Changes(profile: string | undefined, priors: Priors, current: CanonicalSettings, map: ParamMap, pipeline: Pipeline): Record<string, CanonicalValue> {
  const out: Record<string, CanonicalValue> = {};
  if (profile !== undefined && current["camera_profile"] !== profile) out["camera_profile"] = profile;
  for (const [name, value] of Object.entries(priors)) {
    const spec = map.spec(name, pipeline);
    if (spec?.kind === "number") {
      const before = current[name];
      if (typeof before !== "number" || typeof value !== "number") continue; // e.g. dropped by a monochrome profile
      const after = roundForSlider(name, Math.min(spec.max, Math.max(spec.min, before + value)));
      if (after !== before) out[name] = after;
    } else if (!canonicalValuesEqual(current[name], value)) {
      out[name] = value as CanonicalValue;
    }
  }
  return out;
}
