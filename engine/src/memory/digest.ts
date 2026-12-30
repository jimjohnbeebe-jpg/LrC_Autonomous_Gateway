// The memory digest (GitHub issue #482, step M0 [stated: Jim, 2026-12-29, "Yes, those are good recommendations, approved"]):
// one compact line per ended edit session, taken from its session log (log\session-log.ts) and nothing else. It is the
// evidence the later steps of #482 will count: what the edit changed, which sliders the user moved in Lightroom during it
// (issue #379), what the engine clamped or refused, how it ended and what the result measured. The digest itself changes
// no edit: tendencies.ts counts its lines (step M2). Pure: store.ts reads and writes the files.

import { z } from "zod";
import { canonicalSettingsSchema, type SessionLogData } from "../log/index.js";

export const DIGEST_SCHEMA_ID = "lrc-avg/memory-digest/1";

const value = z.union([z.number(), z.boolean(), z.string(), z.array(z.number())]);
const counts = z.record(z.string(), z.number().int());

/** One ended session. Objects are not strict, so a later engine's extra fields still read here. */
export const digestLineSchema = z.object({
  schema: z.literal(DIGEST_SCHEMA_ID),
  /** The session log's file name without ".json": what a sweep skips the next time (store.ts). */
  file: z.string(),
  session_id: z.string(),
  started: z.string(),
  ended: z.string(),
  outcome: z.enum(["accept", "revert", "aborted", "abandoned"]),
  ended_by: z.string().nullable(),
  engine: z.string(),
  lightroom: z.string().nullable(),
  client: z.string().nullable(),
  model: z.string().nullable(),
  intent: z.object({ id: z.string(), source: z.string() }),
  mode: z.enum(["converge", "variants"]),
  tone_mode: z.string().nullable(),
  photo: z.object({ uuid: z.string(), pipeline: z.string().nullable(), camera_profile: z.string().nullable(), process_version: z.string() }),
  /** Passes by kind (pass0, step, mask, crop). */
  passes: counts,
  /** Each setting whose value at the end differs from the one before the session: [before, at the end]. Null: one of the two is not in the log. */
  changed: z.record(z.string(), z.tuple([value.nullable(), value.nullable()])).nullable(),
  /** The sliders the user moved in Lightroom during the edit, in order. */
  /** `target` (step M2): the photo it was moved on, "master" or a copy's letter; absent in the lines of step M0. */
  user_moves: z.array(z.object({ name: z.string(), before: value, after: value, target: z.string().optional() })),
  /** Variants mode (step M2): the copy the user kept, null when none was picked; absent in the lines of step M0. */
  picked: z.string().nullable().optional(),
  /** How often each setting was clamped to its range, and refused, over all passes. */
  clamped: counts,
  refused: counts,
  /** Guardrail actions by kind (corrected, unmet, reverted, advisory). */
  guardrail: counts,
  /**
   * What the last render of the photo measured, as the session left it: after an accept the kept photo (the pick in
   * Variants mode), after "abandoned" the master as it was left. Null after a revert or an Abort, which put the
   * master back to a state no pass rendered, and when no pass rendered the photo.
   */
  result: z
    .object({
      clip_high_pct: z.number(),
      clip_low_pct: z.number(),
      L: z.object({ p5: z.number(), p50: z.number(), p95: z.number() }).nullable(),
      zones: z.array(z.number()).nullable(),
      cf: z.number().nullable(),
      rms: z.number().nullable(),
    })
    .nullable(),
  /** The ids of the learned preferences in force during the edit, so later counts can leave their own effect out. None before step M2. */
  overlays: z.array(z.string()),
  /** Step M2: those learned preferences, each with its slider and the offset the edit started from (learned.ts). */
  learned: z.array(z.object({ id: z.string(), name: z.string(), value: z.number() })).optional(),
});
export type DigestLine = z.infer<typeof digestLineSchema>;

const settings = canonicalSettingsSchema;
type Settings = z.infer<typeof settings>;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function tally(names: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const n of names) out[n] = (out[n] ?? 0) + 1;
  return out;
}

/** before -> at the end, for the settings that differ; a setting only one side names has null on the other. */
export function changedSettings(before: Settings, after: Settings): Record<string, [Settings[string] | null, Settings[string] | null]> {
  const out: Record<string, [Settings[string] | null, Settings[string] | null]> = {};
  for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const [a, b] = [before[name] ?? null, after[name] ?? null];
    if (!same(a, b)) out[name] = [a, b];
  }
  return out;
}

function result(log: SessionLogData): DigestLine["result"] {
  // A revert or an Abort keeps the master as it was before (session\end.ts), whatever was picked (Greptile, PR #483).
  if (log.outcome !== "accept" && log.outcome !== "abandoned") return null;
  const kept = log.outcome === "accept" ? (log.picked ?? "master") : "master";
  const m = log.passes.findLast((p) => p.target === kept)?.metrics_after;
  if (!m) return null;
  const p = m.perceptual;
  return {
    clip_high_pct: m.clip_high_pct,
    clip_low_pct: m.clip_low_pct,
    L: p ? { p5: p.L.p5, p50: p.L.p50, p95: p.L.p95 } : null,
    zones: p?.zones ?? null,
    cf: p?.cf ?? null,
    rms: p?.rms ?? null,
  };
}

/**
 * The digest line of a session log, or null while the session has not ended. `file`: the log's file name without
 * ".json". "Before" is the log's `start` (engine 0.29.0 and later), else what the first pass on the master read.
 */
export function digestOf(log: SessionLogData, file: string): DigestLine | null {
  if (log.ended === null || log.outcome === null) return null;
  const before = log.start?.settings ?? log.passes.find((p) => p.target === "master")?.settings_before ?? null;
  return {
    schema: DIGEST_SCHEMA_ID,
    file,
    session_id: log.session_id,
    started: log.started,
    ended: log.ended,
    outcome: log.outcome,
    ended_by: log.ended_by?.source ?? null,
    engine: log.engine_version,
    lightroom: log.lightroom?.lrc_version ?? null,
    client: log.client ? `${log.client.name} ${log.client.version}` : null,
    model: log.model ?? null,
    intent: { id: log.intent.id, source: log.intent.source },
    mode: log.mode,
    tone_mode: log.tone_mode ?? null,
    photo: { uuid: log.target.uuid, pipeline: log.target.pipeline ?? null, camera_profile: log.target.camera_profile, process_version: log.target.process_version },
    passes: tally(log.passes.map((p) => p.kind)),
    changed: before && log.final_settings ? changedSettings(before, log.final_settings) : null,
    user_moves: (log.user_moves ?? []).map(({ name, before: b, after, target }) => ({ name, before: b, after, target })),
    picked: log.picked,
    clamped: tally(log.passes.flatMap((p) => p.clamped.map((c) => c.name))),
    refused: tally(log.passes.flatMap((p) => p.refused.map((r) => r.name))),
    guardrail: tally(log.passes.flatMap((p) => p.guardrail_actions.map((g) => g.kind))),
    result: result(log),
    overlays: (log.learned ?? []).map((l) => l.id),
    ...(log.learned ? { learned: log.learned } : {}),
  };
}
