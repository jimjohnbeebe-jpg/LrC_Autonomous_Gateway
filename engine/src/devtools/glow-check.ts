// `npm run glow:check` (GitHub issue #348): Glow through this engine on Lightroom Classic 16, on a raw and a JPEG the
// run imported itself (glow-check-cli.ts). It asks nothing and measures every answer. What Lightroom's menu calls the
// styles, and whether the picture looks right, are not checked here. Report: docs\reports\phase11\GLOW-348.md.

import sharp from "sharp";
import type { BridgeClient } from "../bridge/index.js";
import type { Tools } from "../mcp/index.js";
import { CANONICAL_PARAMS } from "../params/canonical.js";
import type { PreviewService } from "../preview/index.js";
import { call, type Json } from "./library-check.js";
import { describeError } from "./phase1-check.js";

export type GlowPhoto = { uuid: string; filename: string };
export type GlowStep = { step: string; ok: boolean; ms: number; detail: unknown };
export type GlowDeps = { client: BridgeClient; tools: Tools; previews: PreviewService; stamp: string; say: (l: string) => void };

const NAMES = [...CANONICAL_PARAMS.keys()].filter((n) => n.startsWith("glow."));
const KEYS = NAMES.map((n) => (CANONICAL_PARAMS.get(n) as { sdkKey: string }).sdkKey);
/** "Bright": a pixel whose luma before was at least this. */
const BRIGHT = 192;

const pick = (from: Json | undefined, names: readonly string[]): Json => Object.fromEntries(names.map((n) => [n, from?.[n] ?? null]));
const same = (a: Json, b: Json): boolean => JSON.stringify(a) === JSON.stringify(b);
/** `j`, unless the tool refused: then the step fails with what it said. */
const answered = (j: Json): Json => {
  if (typeof j["code"] === "string") throw new Error(`${j["code"]}: ${String(j["message"])}`);
  return j;
};

/** How two renders of one size differ: the share of pixels changed, and the mean luma change in bright and other areas. */
export async function compareRenders(before: Buffer, after: Buffer): Promise<Json> {
  const grey = (b: Buffer): Promise<Buffer> => sharp(b).greyscale().raw().toBuffer();
  const [a, b] = [await grey(before), await grey(after)];
  if (a.length !== b.length) throw new Error(`the renders differ in size: ${a.length} and ${b.length} pixels`);
  let changed = 0;
  const sum = { bright: 0, rest: 0 };
  const count = { bright: 0, rest: 0 };
  for (let i = 0; i < a.length; i++) {
    const d = (b[i] as number) - (a[i] as number);
    const where = (a[i] as number) >= BRIGHT ? "bright" : "rest";
    sum[where] += d;
    count[where]++;
    if (Math.abs(d) > 2) changed++;
  }
  const mean = (w: "bright" | "rest"): number => (count[w] ? Math.round((sum[w] / count[w]) * 100) / 100 : 0);
  return { changed_pct: Math.round((changed / a.length) * 10000) / 100, bright_pixels: count.bright, bright_luma_change: mean("bright"), other_luma_change: mean("rest") };
}

export async function runGlow(d: GlowDeps, photos: readonly GlowPhoto[]): Promise<GlowStep[]> {
  const { client, tools } = d;
  const steps: GlowStep[] = [];
  const step = async (name: string, fn: () => Promise<{ ok: boolean; detail: unknown }>): Promise<void> => {
    d.say(`${name} ...`);
    const start = performance.now();
    let out: { ok: boolean; detail: unknown };
    try {
      out = await fn();
    } catch (err) {
      out = { ok: false, detail: describeError(err) };
    }
    steps.push({ step: name, ms: Math.round(performance.now() - start), ...out });
    if (!out.ok) d.say("  FAILED");
  };
  for (const p of photos) await checkPhoto(d, p, step);
  return steps;

  async function checkPhoto({ previews }: GlowDeps, p: GlowPhoto, run: typeof step): Promise<void> {
    const uuid = p.uuid;
    const tag = p.filename;
    const settings = async (): Promise<Json> => (await client.request("get_settings", { photo_uuid: uuid })).settings as Json;
    const keys = async (): Promise<Json> => pick(await settings(), KEYS);
    const render = async (): Promise<Buffer> => (await previews.render({ longEdge: 1600, quality: 90, photoUuid: uuid })).jpeg;
    await client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const start = await keys();

    await run(`${tag}: ranges as ours`, async () => {
      const j = answered(await call(tools, "lr_get_develop_range", { uuid, params: NAMES }));
      return { ok: (j["differ"] as unknown[]).length === 0 && Object.keys(j["ranges"] as Json).length === NAMES.length, detail: j };
    });
    await run(`${tag}: session, two passes, read back, render, revert`, async () => {
      const begun = answered(await call(tools, "lr_begin_session", { return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } }));
      const session_id = begun["session_id"] as string;
      let detail: Json = {};
      try {
        const before = await render();
        const first = answered(await call(tools, "lr_step", { session_id, rationale: "glow check 1", return_image: "none", settings: { "glow.amount": 80, "glow.style": 2, "glow.range": -20, "glow.spread": 15, "glow.warmth": 30 } }));
        const second = answered(await call(tools, "lr_step", { session_id, rationale: "glow check 2", return_image: "none", settings: { "glow.amount": 30, "glow.style": 1 } }));
        const context = pick(answered(await call(tools, "lr_get_active_photo_context", {}))["settings"] as Json, NAMES);
        const meta = answered(await call(tools, "lr_get_metadata", { uuids: [uuid], raw: true }))["photos"] as Array<{ develop?: { settings?: Json } }>;
        const metadata = pick(meta[0]?.develop?.settings, NAMES);
        const render_change = await compareRenders(before, await render());
        detail = { first: pick(first["settings"] as Json, NAMES), second: pick(second["settings"] as Json, NAMES), context, metadata, render_change };
      } finally {
        detail["ended"] = await call(tools, "lr_end_session", { session_id, outcome: "revert" });
      }
      const after = await keys();
      // Pass 1: amount capped at 30; pass 2: 30 x decay 0.6 = 18 more. The style goes 1 -> 3 -> 4, uncapped.
      const want = { "glow.amount": 48, "glow.style": 4, "glow.range": 30, "glow.spread": 65, "glow.warmth": 30 };
      const context = detail["context"] as Json;
      const changed = (detail["render_change"] as Json | undefined)?.["changed_pct"] as number | undefined;
      return { ok: same(pick(context, Object.keys(want)), want) && same(context, detail["metadata"] as Json) && (changed ?? 0) > 0 && same(after, start), detail: { ...detail, start, after_revert: after } };
    });
    const byKey = { Glow: 40, GlowStyle: 2, GlowRange: 30, GlowSpread: 35, GlowWarmth: 20, GlowDirection: 45, GlowDirectionalSoftness: 25 };
    await run(`${tag}: lr_set_develop_settings by key, then lr_reset`, async () => {
      const set = answered(await call(tools, "lr_set_develop_settings", { uuids: [uuid], settings: byKey }));
      const written = await keys();
      const reset = answered(await call(tools, "lr_reset", { uuids: [uuid], confirm: true }));
      const after = await keys();
      return { ok: same(written, byKey) && same(after, start), detail: { set, written, reset, after_reset: after } };
    });
    await run(`${tag}: snapshot round trip`, async () => {
      answered(await call(tools, "lr_set_develop_settings", { uuids: [uuid], settings: { Glow: 25 } }));
      const made = answered(await call(tools, "lr_create_snapshot", { uuid, name: `glow check ${d.stamp}` }))["snapshot"] as { id: string };
      answered(await call(tools, "lr_set_develop_settings", { uuids: [uuid], settings: { Glow: 60 } }));
      const applied = answered(await call(tools, "lr_apply_snapshot", { uuid, snapshot_id: made.id, confirm: true }));
      const glow = (await settings())["Glow"];
      answered(await call(tools, "lr_reset", { uuids: [uuid], confirm: true }));
      return { ok: glow === 25, detail: { applied, glow_after_apply: glow } };
    });
  }
}
