// `npm run sdk16:dump` (GitHub issue #345): what photo:getDevelopSettings() holds on Lightroom Classic 16.1, for the
// states issues #348 (Glow), #349 (color grading in masks), #360 (HDR on and off) and #383 (ReshapeAmount) wait for.
// Each state is saved as a dump that spikes\S5\pin.ts reads. The names tried below are candidates from the 16.1 SDK
// reference (LrDevelopController.html, introduction), used here only to ask Lightroom about them: a key is pinned from
// the dumps alone (.claude\rules\03-lightroom.md). The steps ask nothing and write only to photos this run imported.
// Report: docs\reports\phase11\SDK16-BASELINE.md.

import type { BridgeClient } from "../bridge/index.js";
import { MASK_TABLE_KEY } from "../params/index.js";
import { describeError } from "./phase1-check.js";

type Json = Record<string, unknown>;
export const GLOW = ["Glow", "GlowStyle", "GlowRange", "GlowSpread", "GlowWarmth", "GlowDirection", "GlowDirectionalSoftness"] as const;
const WHEELS = ["Shadow", "Midtone", "Highlight", "Global"].flatMap((w) => ["Hue", "Sat", "Lum"].map((p) => `local_Colorgrade${w}${p}`));
export const MASK_GRADE: readonly string[] = [...WHEELS, "local_ColorgradeBlending", "local_ColorgradeBalance"];
const RESHAPE = "ReshapeAmount";
const HDR = "HDREditMode";

export type DumpPhoto = { uuid: string; filename: string };
export type DumpStep = { step: string; ok: boolean; detail: unknown };
export type DumpDeps = { client: BridgeClient; raw: DumpPhoto; rendered: DumpPhoto; stamp: string; say: (l: string) => void; save: (label: string, dump: unknown) => void };

/** Keys whose value differs between two settings tables, with both values. */
export function changed(before: Json, after: Json): Json {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return Object.fromEntries(keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map((k) => [k, { before: before[k] ?? null, after: after[k] ?? null }]));
}

const need = (missing: readonly string[], what: string): void => {
  if (missing.length > 0) throw new Error(`Lightroom gave no ${what} for ${missing.join(", ")}`);
};

export async function runDump(d: DumpDeps): Promise<DumpStep[]> {
  const { client } = d;
  const steps: DumpStep[] = [];
  const step = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    d.say(`${name} ...`);
    try {
      steps.push({ step: name, ok: true, detail: await fn() });
    } catch (err) {
      steps.push({ step: name, ok: false, detail: describeError(err) });
      d.say(`  did not run to its end: ${describeError(err)}`);
    }
  };
  const settingsOf = async (p: DumpPhoto): Promise<Json> => (await client.request("get_settings", { photo_uuid: p.uuid })).settings as Json;
  const dump = async (p: DumpPhoto, state: string): Promise<Json> => {
    const settings = await settingsOf(p);
    d.save(state, { meta: { check: "sdk16-dump", filename: p.filename, state, lr_version: client.hello()?.lrc_version, captured_at: new Date().toISOString() }, settings });
    return settings;
  };
  /** Writes one table and answers which keys moved; throws unless every key reads back as written. */
  const write = async (p: DumpPhoto, settings: Json): Promise<Json> => {
    const before = await settingsOf(p);
    const answer = await client.request("set_develop_settings", { photo_uuid: p.uuid, settings, history_name: "AVG sdk16 dump", snapshot_name: `AVG sdk16 dump ${d.stamp}` }, { timeoutMs: 60_000 });
    const after = await settingsOf(p);
    const lost = Object.keys(settings).filter((k) => after[k] !== settings[k]);
    if (answer.status !== "set" || lost.length > 0) throw new Error(`not written as asked (${lost.join(", ") || "status"}): ${JSON.stringify(answer)}`);
    return { asked: settings, status: answer, moved: changed(before, after) };
  };

  for (const [p, state] of [[d.raw, "raw-default"], [d.rendered, "jpeg-default"]] as const) {
    await step(`${state}`, async () => {
      await client.request("select_photo", { uuid: p.uuid, in_develop: true }, { timeoutMs: 60_000 });
      const s = await dump(p, state);
      need([...GLOW, RESHAPE, HDR].filter((k) => typeof s[k] !== "number"), "keys");
      return { keys: Object.keys(s).length, named: Object.fromEntries([...GLOW, RESHAPE, HDR].map((k) => [k, s[k] ?? null])) };
    });
    await step(`${state}: ranges`, async () => {
      const names = [...GLOW, RESHAPE, HDR];
      const answer = await client.request("get_develop_range", { photo_uuid: p.uuid, params: names.map((name) => ({ name, candidates: [name] })) }, { timeoutMs: 60_000 });
      need(names.filter((n) => typeof answer.ranges.find((r) => r.name === n)?.max !== "number"), "ranges");
      return answer;
    });
  }
  for (const p of [d.raw, d.rendered]) {
    const kind = p === d.raw ? "raw" : "jpeg";
    await step(`${kind}: Glow 40 alone`, async () => ({ ...(await write(p, { Glow: 40 })), dump: Object.keys(await dump(p, `${kind}-glow`)).length }));
  }
  for (const p of [d.raw, d.rendered]) {
    const kind = p === d.raw ? "raw" : "jpeg";
    for (const [key, value] of [["GlowRange", 30], ["GlowSpread", 35], ["GlowWarmth", 20], ["GlowDirection", 45], ["GlowDirectionalSoftness", 25]] as const) await step(`${kind}: ${key} ${value}`, () => write(p, { [key]: value }));
    for (const style of [0, 1, 2, 3, 4]) await step(`${kind}: GlowStyle ${style}`, () => write(p, { GlowStyle: style }));
  }
  await step("jpeg: ReshapeAmount 30", () => write(d.rendered, { [RESHAPE]: 30 }));
  await step("raw-glow-all", async () => Object.keys(await dump(d.raw, "raw-glow-all")).length);
  await step("raw: ReshapeAmount 30", async () => ({ ...(await write(d.raw, { [RESHAPE]: 30 })), dump: Object.keys(await dump(d.raw, "raw-reshape")).length }));
  await step("raw: HDR on", async () => ({ ...(await write(d.raw, { [HDR]: 1 })), dump: Object.keys(await dump(d.raw, "raw-hdr-on")).length }));
  await step("raw: HDR off", async () => ({ ...(await write(d.raw, { [HDR]: 0 })), dump: Object.keys(await dump(d.raw, "raw-hdr-off")).length }));
  await step("raw: a sky mask and its color grading values", async () => {
    await client.request("select_photo", { uuid: d.raw.uuid, in_develop: true }, { timeoutMs: 60_000 });
    const made = await client.request("create_ai_mask_dc", { target_uuid: d.raw.uuid, subtype: "sky" }, { timeoutMs: 40_000 });
    // The plugin waits 12 s; on a busy machine the mask came later (run 2, 2026-12-26), so it is looked for here too.
    for (let i = 0; i < 60 && !((await settingsOf(d.raw))[MASK_TABLE_KEY] as Json[] | undefined)?.length; i++) await new Promise((r) => setTimeout(r, 2000));
    const table = (await dump(d.raw, "raw-mask"))[MASK_TABLE_KEY] as Json[] | undefined;
    const id = table?.[0]?.["CorrectionID"];
    if (typeof id !== "string") throw new Error(`no mask was made: ${JSON.stringify(made)}`);
    const read = await client.request("mask_controller", { target_uuid: d.raw.uuid, mask_id: id, read: MASK_GRADE }, { timeoutMs: 40_000 });
    need(MASK_GRADE.filter((k) => typeof read.after[k] !== "number"), "mask values");
    return { made, fields: Object.keys(table?.[0] ?? {}).sort(), read };
  });
  return steps;
}
