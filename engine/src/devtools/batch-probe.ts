// `npm run batch:probe` (GitHub issue #347): the issue's five questions about one batch write, each answered by
// measurement. The CLI (batch-probe-cli.ts) makes the photos and connects; every write here is on those photos.
// Report: docs\reports\phase11\BATCH-347.md.

import { existsSync, renameSync } from "node:fs";
import { computed, firstComponent, tableSettings, type Correction } from "../params/index.js";
import { C } from "../params/mask-table.js";
import { COMPUTE_MS, HISTORY, lab, darkSky, sleep, sourceMasks, waitComputed, type Batch, type Deps, type Json, type Lab } from "./batch-probe-lab.js";
import { aiParts, footprint, settled, shares, withPings } from "./batch-probe-measure.js";
import { describeError } from "./phase1-check.js";

/** The five photos imported, A to E, then `off` (--offline only) with its file. */
export type Imported = { uuids: [string, string, string, string, string]; off?: { uuid: string; path: string } };
export type Step = { step: string; ok: boolean; ms: number; detail: unknown; not_measured?: string };
/** The last of the 45 timing copies: Jim reads its History, and the first photo's. */
export const LAST_TIMING_COPY = `${HISTORY} 45`;

const VARIANTS = [
  { name: "catalog, update_ai true", route: "catalog", update_ai: true },
  { name: "catalog, update_ai false", route: "catalog", update_ai: false },
  { name: "paste, merge", route: "paste", update_ai: true, replace_masks: false },
  { name: "paste, replace", route: "paste", update_ai: true, replace_masks: true },
] as const;
const OWN = "AVG own";

type Targets = { variant: (typeof VARIANTS)[number]; photos: [string, string] };
type Set_ = { timing: string[]; refB: string; refC: string; targets: Targets[]; lock: string };

/** Every virtual copy the run needs, made before any write or mask: 10 and 50 timing photos, and the mask targets. */
async function copies(d: Deps, l: Lab, photos: Imported): Promise<Set_> {
  const [, b, c] = photos.uuids;
  const hold_id = `batch-probe-${d.stamp}`;
  await d.client.request("hold_view", { hold_id });
  let n = 0;
  const copy = (of: string): Promise<string> => l.copy(of, `${HISTORY} ${(n += 1)}`);
  try {
    const timing: string[] = [...photos.uuids];
    for (let i = 0; timing.length < 50; i++) timing.push(await copy(photos.uuids[i % 5] as string));
    const targets: Targets[] = [];
    for (const variant of VARIANTS) targets.push({ variant, photos: [await copy(b), await copy(c)] });
    return { timing, refB: await copy(b), refC: await copy(c), targets, lock: await copy(b) };
  } finally {
    await d.client.request("release_view", { hold_id }, { timeoutMs: 60_000 });
  }
}

/** Question 2: 10 and 50 photos, "photo" against "catalog", twice each in turn; every photo read back. */
async function timings(d: Deps, l: Lab, timing: string[]): Promise<Json[]> {
  const rows: Json[] = [];
  let k = 0;
  for (const n of [10, 50]) {
    for (const [round, route] of [[1, "photo"], [1, "catalog"], [2, "photo"], [2, "catalog"]] as const) {
      const uuids = timing.slice(0, n);
      const history_name = `${HISTORY} n${n} ${route} ${round}`;
      // A new value each time, so that no write is one the photo already has.
      const sdk = await l.plain(uuids[0] as string, { exposure: (k += 1) / 20 });
      d.say(`  ${n} photos, route ${route}, round ${round}`);
      const got = await l.batch({ route, photo_uuids: uuids, settings: sdk, history_name, update_ai: false });
      const t0 = performance.now();
      let written = 0;
      for (const uuid of uuids) if (d.map.verifyReadback(sdk, await l.settings(uuid)).length === 0) written += 1;
      rows.push({ photos: n, route, round, history_name, ...got, written, readback_ms: Math.round(performance.now() - t0) });
    }
  }
  return rows;
}

/** One target after a variant's write: its AI parts against A's, its own mask, and where its render darkened. */
async function judge(d: Deps, l: Lab, uuid: string, label: string, seen: { before: Buffer; own: Uint8Array; a: { footprint: Uint8Array; entries: Correction[] } }): Promise<Json> {
  const t0 = performance.now();
  let entries = await l.table(uuid);
  // A digest may follow the call: the wait is measured, not assumed.
  while (!settled(aiParts(entries)) && performance.now() - t0 < 30_000) {
    await sleep(1000);
    entries = await l.table(uuid);
  }
  const waited_ms = Math.round(performance.now() - t0);
  const source = aiParts(seen.a.entries);
  const parts = aiParts(entries).map((p) => {
    const from = source.find((s) => s.mask === p.mask)?.fields ?? {};
    const differs = Object.fromEntries(Object.keys(p.fields).map((k) => [k, JSON.stringify(p.fields[k]) !== JSON.stringify(from[k])]));
    return { mask: p.mask, fields: p.fields, differs_from_a: differs };
  });
  const after = await l.render(uuid, label);
  return {
    masks: entries.map((e) => e[C.name]),
    own_mask_kept: entries.some((e) => e[C.name] === OWN),
    ai_parts: parts,
    source_ai_parts: source,
    waited_for_digest_ms: waited_ms,
    ...shares(await footprint(seen.before, after), seen.own, seen.a.footprint),
  };
}

/** Question 1: A's Sky and Subject masks written to copies of B and C by each variant. */
async function masks(d: Deps, l: Lab, a: string, set: Set_): Promise<Json> {
  d.say("  A's masks, and B's and C's own skies");
  const source = await sourceMasks(d, l, a);
  const own = [(await darkSky(d, l, set.refB, "B-own")).footprint, (await darkSky(d, l, set.refC, "C-own")).footprint] as const;
  const variants: Json[] = [];
  for (const [n, { variant, photos }] of set.targets.entries()) {
    d.say(`  ${variant.name}`);
    const before: Buffer[] = [];
    for (const [i, uuid] of photos.entries()) {
      if (variant.route === "paste") await l.addEntry(uuid, "linear", OWN);
      before.push(await l.render(uuid, `v${n + 1}-${"BC"[i]}-before`));
    }
    const base = { photo_uuids: [...photos], history_name: `${HISTORY} masks ${n + 1}`, update_ai: variant.update_ai };
    const payload: Batch =
      variant.route === "paste"
        ? { ...base, route: "paste", source_uuid: a, replace_masks: variant.replace_masks }
        : { ...base, route: "catalog", settings: tableSettings(source.entries, false) };
    const got = await l.batch(payload);
    const targets: Json[] = [];
    for (const [i, uuid] of photos.entries()) {
      targets.push(await judge(d, l, uuid, `v${n + 1}-${"BC"[i]}-after`, { before: before[i] as Buffer, own: own[i] as Uint8Array, a: source }).catch((err: unknown) => ({ error: describeError(err) })));
    }
    variants.push({ variant: variant.name, ...got, targets });
  }
  return { subject_mask_on_a: source.subject, variants };
}

/**
 * Question 5: Lightroom makes its own AI mask on one photo (createNewMask, outside any write gate, so the batch's gate
 * is not waiting for it), and the batch is written over that photo and two others, again until the plugin saw it locked
 * or the mask is done.
 */
async function locked(d: Deps, l: Lab, set: Set_): Promise<Json> {
  const others = [set.timing[5] as string, set.timing[6] as string];
  const uuids = [set.lock, ...others];
  await d.client.request("select_photo", { uuid: set.lock, in_develop: true }, { timeoutMs: 60_000 });
  const mask: { done: boolean; id?: string; error?: string } = { done: false };
  const creating = d.client
    .request("create_ai_mask_dc", { target_uuid: set.lock, subtype: "sky" }, { timeoutMs: 40_000 })
    .then((made) => { const id = made.new_ids[0]; if (id !== undefined) mask.id = id; }, (err: unknown) => { mask.error = describeError(err); })
    .then(() => { mask.done = true; });
  const t0 = performance.now();
  let attempts = 0;
  let sdk: Record<string, unknown>;
  let got: Awaited<ReturnType<Lab["batch"]>>;
  let seen = false;
  for (;;) {
    attempts += 1;
    sdk = await l.plain(others[0] as string, { exposure: -0.5 - attempts / 100 });
    got = await l.batch({ route: "catalog", photo_uuids: uuids, settings: sdk, history_name: `${HISTORY} locked ${attempts}`, update_ai: false });
    seen = got.value?.locked.includes(set.lock) === true;
    if (seen || got.error !== undefined || performance.now() - t0 >= COMPUTE_MS) break;
    // The mask is done, or none was made: nothing is left that could hold the photo.
    if (mask.done && (mask.id === undefined || computed(firstComponent(await l.table(set.lock), mask.id) ?? {}))) break;
    await sleep(500);
  }
  const written = async (): Promise<boolean[]> => {
    const out: boolean[] = [];
    for (const uuid of uuids) out.push(d.map.verifyReadback(sdk, await l.settings(uuid)).length === 0);
    return out;
  };
  const at_once = await written();
  const gate = await d.client.request("probe_write_gate", {}, { timeoutMs: 15_000 });
  await creating;
  const mask_computed = mask.id !== undefined && (await waitComputed(l, set.lock, mask.id)) !== null;
  return { locked_seen: seen, attempts, create: mask, ...got, written_at_once: at_once, gate_after: gate, mask_computed, waited_at_most_ms: COMPUTE_MS, written_after_compute: await written(), photo_order: "the locked photo first" };
}

/** Question 4: the file of one photo moved away, then a batch with update_ai true over it and one other. */
async function offline(d: Deps, l: Lab, off: { uuid: string; path: string }, other: string): Promise<Json> {
  const sdk = await l.plain(other, { exposure: 0.75 });
  await l.addEntry(off.uuid, "sky", "AVG offline sky");
  const away = `${off.path}.away`;
  renameSync(off.path, away);
  try {
    d.say("  if Lightroom shows a dialog, leave it: this step ends by itself after 2 minutes, then click OK");
    const got = await l.batch({ route: "catalog", photo_uuids: [off.uuid, other], settings: sdk, history_name: `${HISTORY} offline`, update_ai: true }, 120_000);
    const written: Json = {};
    for (const [name, uuid] of [["moved", off.uuid], ["other", other]] as const) {
      written[name] = await l.settings(uuid).then((s) => d.map.verifyReadback(sdk, s).length === 0, describeError);
    }
    // The dialog may outlast the call: ping on for 30 s more, while the file is still away.
    const { pings: after_pings } = await withPings(l.ping, () => sleep(30_000));
    return { ...got, after_pings, written };
  } finally {
    if (existsSync(away)) renameSync(away, off.path);
  }
}

type Answer = { value?: { error?: string }; error?: string };
type Masked = { subject_mask_on_a: boolean; variants: Array<Answer & { variant: string; targets: Array<{ error?: string }> }> };

/** Why a step's answer does not measure its question, or null: a command that was refused raises nothing here. */
const UNMEASURED = {
  time: (rows: Array<Answer & { photos: number; route: string; round: number }>): string | null => {
    const bad = rows.filter((r) => !r.value || r.value.error !== undefined);
    return bad.length === 0 ? null : `no write to time in ${bad.map((r) => `${r.photos} ${r.route} ${r.round}`).join(", ")}`;
  },
  masks: (m: Masked): string | null => {
    if (!m.subject_mask_on_a) return "Lightroom made no Subject mask on A";
    const bad = m.variants.filter((v) => !v.value || v.targets.some((t) => t.error !== undefined));
    return bad.length === 0 ? null : `no result for ${bad.map((v) => v.variant).join("; ")}`;
  },
  locked: (q: { locked_seen: boolean }): string | null => (q.locked_seen ? null : "no photo was seen locked, so no write to a locked photo was tried"),
  offline: (q: Answer): string | null => (q.value || /no response within/.test(q.error ?? "") ? null : `no answer and no timeout: ${q.error}`),
};

/** All the questions, in order; `save` is called after each, so a hang leaves what was measured. */
export async function runBatchProbe(d: Deps, photos: Imported, save: (steps: Step[]) => void): Promise<Step[]> {
  const l = lab(d);
  const steps: Step[] = [];
  const step = async <T>(name: string, fn: () => Promise<T>, unmeasured: (detail: T) => string | null = () => null): Promise<void> => {
    d.say(`${name} ...`);
    const start = performance.now();
    const done = await fn().then(
      (detail) => {
        const why = unmeasured(detail);
        return why === null ? { ok: true, detail } : { ok: false, detail, not_measured: why };
      },
      (err: unknown) => ({ ok: false, detail: describeError(err) as unknown, not_measured: "it did not run to its end" }),
    );
    steps.push({ step: name, ms: Math.round(performance.now() - start), ...done });
    if ("not_measured" in done) d.say(`  NOT MEASURED, ${name}: ${done.not_measured}${typeof done.detail === "string" ? ` (${done.detail})` : ""}`);
    save(steps);
  };
  let set: Set_ | undefined;
  await step("virtual copies", async () => (set = await copies(d, l, photos)));
  if (!set) return steps;
  const made = set;
  await step("question 2: time", () => timings(d, l, made.timing) as Promise<Parameters<typeof UNMEASURED.time>[0]>, UNMEASURED.time);
  await step("question 1: masks", () => masks(d, l, photos.uuids[0], made) as Promise<Masked>, UNMEASURED.masks);
  await step("question 5: a locked photo", () => locked(d, l, made) as Promise<{ locked_seen: boolean }>, UNMEASURED.locked);
  const off = photos.off;
  if (off) await step("question 4: an unavailable original", () => offline(d, l, off, made.timing[7] as string) as Promise<Answer>, UNMEASURED.offline);
  return steps;
}
