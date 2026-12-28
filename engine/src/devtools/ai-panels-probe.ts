// What `npm run ai-panels:probe` (ai-panels-probe-cli.ts; GitHub issues #355 and #356) does with one photo open in Develop:
// one panel call at a time through the plugin's spike (EnhanceProbe.lua), then everything Lightroom says about the photo
// read until nothing changes any more, then the picture, twice: a second picture that differs says the signals went quiet
// before the result was finished. The cases are in ai-panels-cases.ts. What each step should give is written beforehand,
// here and in docs\reports\phase11\AI-PANELS-356.md; a step that gives something else is an answer, not a failure.

import type { CommandPayloads } from "../bridge/index.js";
import type { Tools } from "../mcp/index.js";
import { differingSettings, type SdkSettings } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { lab, sleep, type Deps } from "./batch-probe-lab.js";
import type { Json } from "./library-check.js";
import { imageDiff, isSame, type Diff } from "./mask-copy-probe.js";
import { describeError } from "./phase1-check.js";

/** poll: between two looks; quiet: no change for this long counts as finished; cap: the longest wait; again: before the second picture; settle: after a photo is opened; until: how long a change that was foretold may take to show [inference: the figures]. */
export type Pace = { poll: number; quiet: number; cap: number; again: number; settle: number; until: number };
export const PACE: Pace = { poll: 500, quiet: 5000, cap: 180_000, again: 10_000, settle: 3000, until: 60_000 };
export type Act = NonNullable<CommandPayloads["enhance_probe"]["act"]>;
/** `ok`: as expected; null: nothing was predicted. `must`: a tool's step, whose failure fails the probe. */
export type Row = { case: string; step: string; expected: string; ok: boolean | null; must?: true; seen: unknown };
export type Rig = Deps & { tools: Tools; rows: Row[]; pace: Pace };

/** What Lightroom says of the photo at one moment: both panels, the AI status and the stored settings. */
type Look = { enhance: Json | null; reflection: Json | null; reflection_error: string | null; tool: string | null; ai: Json | null; callback_ms: number | null; settings: SdkSettings };
/** One panel call and what followed. changes: each signal's change, ms after the call; finished_ms: the last of them, null when they still changed at the cap. */
export type Acted = { call_ms: number | null; error: string | null; changes: Array<{ ms: number; signal: string; now: unknown }>; finished_ms: number | null; settings_changed: string[]; look: Look };

/** A panel call can hold Lightroom while it computes [inference]. */
const CALL_TIMEOUT_MS = 300_000;
const slow = { timeoutMs: CALL_TIMEOUT_MS };
const timeout = { timeoutMs: WRITE_TIMEOUT_MS };

async function look(d: Rig, uuid: string, act?: Act): Promise<Look & { call_ms: number | null; error: string | null }> {
  const p = await d.client.request("enhance_probe", { photo_uuid: uuid, ...(act ? { act } : {}) }, slow);
  const { uuid: _uuid, found: _found, ...ai } = (await d.client.request("ai_status", { photo_uuids: [uuid] }, slow)).photos[0] ?? { uuid, found: false };
  const { settings } = await d.client.request("get_settings", { photo_uuid: uuid }, slow);
  return { enhance: p.enhance ?? null, reflection: p.reflection ?? null, reflection_error: p.reflection_error ?? null, tool: p.tool ?? null, ai, callback_ms: p.callback_ms ?? null, settings, call_ms: p.call_ms ?? null, error: p.error ?? null };
}

/** The signals that differ between two looks; for the settings the keys, not the values, some of which are long. */
function moved(a: Look, b: Look): Array<{ signal: string; now: unknown }> {
  const out: Array<{ signal: string; now: unknown }> = [];
  for (const k of ["enhance", "reflection", "ai", "callback_ms"] as const) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push({ signal: k, now: b[k] });
  const keys = differingSettings(a.settings, b.settings);
  return keys.length > 0 ? [...out, { signal: "settings", now: keys }] : out;
}

/** The call (none: only a look), then Lightroom's signals until they held still for pace.quiet, and until `shown`, pace.until at most: in run 1 they were still for longer than that before a change showed. */
export async function act(d: Rig, uuid: string, call?: Act, shown: (l: Look) => boolean = () => true): Promise<Acted> {
  const before = await look(d, uuid);
  const t0 = performance.now();
  const { call_ms, error, ...first } = await look(d, uuid, call);
  const changes: Acted["changes"] = [];
  let [last, now]: [Look, Look] = [before, first];
  let since = t0;
  for (;;) {
    const t = performance.now();
    const diff = moved(last, now);
    if (diff.length > 0) since = t;
    for (const c of diff) changes.push({ ms: Math.round(t - t0), ...c });
    last = now;
    const quiet = t - since >= d.pace.quiet && (shown(last) || t - t0 >= d.pace.until);
    if (quiet || t - t0 >= d.pace.cap) {
      return { call_ms, error, changes, finished_ms: quiet ? Math.round(since - t0) : null, settings_changed: differingSettings(before.settings, last.settings), look: last };
    }
    await sleep(d.pace.poll);
    const { call_ms: _ms, error: _error, ...next } = await look(d, uuid);
    now = next;
  }
}

/** Two pictures pace.again apart: `held` false says Lightroom was still computing when its signals had gone quiet. */
export async function twice(d: Rig, uuid: string, name: string): Promise<{ picture: Buffer; held: boolean; diff: Diff | null }> {
  const l = lab(d);
  const first = await l.render(uuid, name);
  await sleep(d.pace.again);
  const picture = await l.render(uuid, `${name}-again`);
  const diff = await imageDiff(first, picture).catch(() => null);
  return { picture, held: diff !== null && isSame(diff, { mean: 0, p999: 0, max: 0 }), diff };
}

/** The photo opened in Develop and left open there. */
export async function open(d: Rig, uuid: string): Promise<void> {
  await d.client.request("select_photo", { uuid, in_develop: true }, timeout);
  await sleep(d.pace.settle);
}

export function row(d: Rig, r: Row): void {
  d.rows.push(r);
  d.say(`    ${r.ok === null ? "recorded   " : r.ok ? "as expected" : "DIFFERENT  "} ${r.step}: ${r.expected}`);
}

/** One case; what it raises ends that case only. */
export async function caseOf(d: Rig, name: string, title: string, fn: () => Promise<void>): Promise<string | null> {
  d.say(`  ${name}: ${title}`);
  try {
    await fn();
    return null;
  } catch (err) {
    d.say(`    stopped: ${describeError(err)}`);
    return `${name}: ${describeError(err)}`;
  }
}

/** The panels' fields a step looks at. */
export const field = (l: Look, panel: "enhance" | "reflection", name: string): unknown => l[panel]?.[name] ?? null;

/** WORKED: every case ran to its end and the tool did as asked; what differs from the prediction is counted apart. */
export function headline(rows: readonly Row[], stopped: readonly string[]): { worked: boolean; line: string } {
  const [tool, other] = [rows.filter((r) => r.must && r.ok === false), rows.filter((r) => !r.must && r.ok === false)];
  const worked = rows.length > 0 && stopped.length === 0 && tool.length === 0;
  const why = [stopped.length > 0 ? `${stopped.length} case(s) stopped early` : "", tool.length > 0 ? `the tool did not do as asked in ${tool.length} step(s)` : ""].filter((s) => s !== "").join(", ");
  return { worked, line: `${worked ? "WORKED: every case ran to its end" : `FAILED: ${why || "nothing was measured"}`}. ${other.length === 0 ? "All predictions held" : `${other.length} answer(s) differ from the prediction (the lines marked DIFFERENT)`}.` };
}
