// `npm run edit:check -- region-color` (issues #420, #421): a region's even patch and its max_delta_e guard on a real raw,
// then one colour read on two photos. Report: docs\reports\phase11\REGION-COLOR-420.md.

import type { MetricsDelta, RegionStats } from "../metrics/index.js";
import { answered, differing, openedSettings, settingsOf, wasIs, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80093.jpg"] as const;
const BOX = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
const LIMIT = 3;
/** A pass may change temperature by 1500 K and tint by 30 at most, less in each later pass (session\rules.ts), so the limit takes a few. */
const STRONG_PASSES = 4;

const regionOf = (j: Json): RegionStats => (j["metrics"] as { regions: RegionStats[] }).regions[0] as RegionStats;
const driftOf = (j: Json) => (j["delta_metrics"] as MetricsDelta).regions[0]?.delta_e_00.baseline;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function run(c: EditCheck): Promise<void> {
  const [raw, jpeg] = c.uuids as [string, string];
  const start = await openedSettings(c, raw);
  const session_id = answered(await call(c.tools, "lr_begin_session", { return_image: "none", max_passes: 8, guardrails: { clip_high_pct: 100, clip_low_pct: 100 } }))["session_id"] as string;
  const pass = async (settings: Json): Promise<Json> => answered(await call(c.tools, "lr_step", { session_id, rationale: "edit check", return_image: "none", settings }));
  const mark = async (): Promise<Json[]> => answered(await call(c.tools, "lr_set_regions", { session_id, regions: [{ kind: "custom", label: "middle", box: BOX, max_delta_e: LIMIT }, { kind: "custom", label: "tiny", box: { ...BOX, w: 0.005, h: 0.005 } }] }))["colors"] as Json[];
  let patch: unknown;
  try {
    await step(c, "lr_set_regions finds a patch, and says when a box is too small", async () => {
      const colors = await mark();
      const [middle, tiny] = colors as [Json, Json];
      patch = middle["patch"];
      return { checks: { "a patch in the middle box": patch !== null && patch !== undefined, "none in the tiny one": tiny["patch"] === null && typeof tiny["note"] === "string" }, detail: colors };
    });
    await step(c, "a strong color change is undone once it passes the limit", async () => {
      const passes: Json[] = [];
      let undone: { limit?: string; reason?: string } | undefined;
      let differ: string[] = ["no pass was undone"];
      while (!undone && passes.length < STRONG_PASSES) {
        const before = await settingsOf(c, raw);
        const j = await pass({ temperature: 3000, tint: 60 });
        undone = j["undone"] as typeof undone;
        const region = regionOf(j);
        const now = await settingsOf(c, raw);
        if (undone) differ = differing(before, now);
        passes.push({ drift: driftOf(j) ?? null, lab: region.lab, patch: region.patch ?? null, temperature: now["Temperature"], tint: now["Tint"], applied: j["applied"], undone: undone ?? null });
      }
      const kept = passes.filter((p) => p["undone"] === null).map((p) => (p["drift"] as { color: number } | null)?.color ?? NaN);
      return { checks: { "undone for the region": undone?.limit === "region" && String(undone.reason).includes("max_delta_e"), "settings as before that pass": differ.length === 0, "every pass kept is within the limit": kept.every((d) => d <= LIMIT) }, detail: { limit: LIMIT, passes, differ } };
    });
    patch = (await mark())[0]?.["patch"]; // measured from here on: the drift so far is near the limit
    await step(c, "+0.3 EV does not trip the guard, on the same patch", async () => {
      const j = await pass({ exposure: 0.3 });
      return { checks: { "not undone": j["undone"] === undefined, "same patch": same(regionOf(j).patch, patch) }, detail: { drift: driftOf(j), lab: regionOf(j).lab } };
    });
    await step(c, "the patch is chosen again after a lens profile switch, and the drift goes on", async () => {
      const on = start["LensProfileEnable"] === 1 ? 0 : 1;
      const switched = await pass({ "lens.profile_enable": on });
      const next = await pass({ exposure: 0.05 });
      const [a, b] = [driftOf(switched)?.color ?? NaN, driftOf(next)?.color ?? NaN];
      return { checks: { "neither pass undone": switched["undone"] === undefined && next["undone"] === undefined, "drift within 1 of before": Math.abs(a - b) < 1 }, detail: { profile: on, drift: [driftOf(switched), driftOf(next)], patches: [regionOf(switched).patch, regionOf(next).patch] } };
    });
    await step(c, "a small white balance change is kept, for the revert to take back", async () => {
      const j = await pass({ temperature: 200, tint: 4 });
      const now = await settingsOf(c, raw);
      const keys = ["Temperature", "Tint"];
      return { checks: { "not undone": j["undone"] === undefined, "both differ from the start": keys.every((k) => now[k] !== start[k]) }, detail: { drift: driftOf(j), ...wasIs(keys, start, now) } };
    });
  } finally {
    await step(c, "the session's revert puts the photo back", async () => {
      const ended = await call(c.tools, "lr_end_session", { session_id, outcome: "revert" });
      const now = await settingsOf(c, raw);
      const differ = differing(start, now);
      return { checks: { "settings as at the start": differ.length === 0 }, detail: { ended: ended["outcome"] ?? ended["code"], differ: wasIs(differ, start, now) } };
    });
  }
  await step(c, "lr_get_photo_stats reads one color on two photos", async () => {
    const j = answered(await call(c.tools, "lr_get_photo_stats", { uuids: [raw, jpeg], color_boxes: [raw, jpeg].map((uuid) => ({ uuid, box: BOX })) }));
    const colors = (j["photos"] as Json[]).map((p) => p["color"] as Json | undefined);
    return { checks: { "both read": colors.every((x) => x?.["lab"] !== undefined), "the second compared with the first": colors[1]?.["delta_e_00"] !== undefined }, detail: colors };
  });
}
