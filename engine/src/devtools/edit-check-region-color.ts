// `npm run edit:check -- region-color` (issues #420, #421): a region's even patch and its max_delta_e guard on a real raw,
// then one colour read on two photos. Report: docs\reports\phase11\REGION-COLOR-420.md.

import type { MetricsDelta, RegionStats } from "../metrics/index.js";
import { answered, differing, settingsOf, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80093.jpg"] as const;
const BOX = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
const LIMIT = 3;

const regionOf = (j: Json): RegionStats => (j["metrics"] as { regions: RegionStats[] }).regions[0] as RegionStats;
const driftOf = (j: Json) => (j["delta_metrics"] as MetricsDelta).regions[0]?.delta_e_00.baseline;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export async function run(c: EditCheck): Promise<void> {
  const [raw, jpeg] = c.uuids as [string, string];
  await c.client.request("select_photo", { uuid: raw, in_develop: true }, { timeoutMs: 60_000 });
  const start = await settingsOf(c, raw);
  const session_id = answered(await call(c.tools, "lr_begin_session", { return_image: "none", max_passes: 8, guardrails: { clip_high_pct: 100, clip_low_pct: 100 } }))["session_id"] as string;
  const pass = async (settings: Json): Promise<Json> => answered(await call(c.tools, "lr_step", { session_id, rationale: "edit check", return_image: "none", settings }));
  let patch: unknown;
  try {
    await step(c, "lr_set_regions finds a patch, and says when a box is too small", async () => {
      const j = answered(await call(c.tools, "lr_set_regions", { session_id, regions: [{ kind: "custom", label: "middle", box: BOX, max_delta_e: LIMIT }, { kind: "custom", label: "tiny", box: { ...BOX, w: 0.005, h: 0.005 } }] }));
      const [middle, tiny] = j["colors"] as [Json, Json];
      patch = middle["patch"];
      return { checks: { "a patch in the middle box": patch !== null && patch !== undefined, "none in the tiny one": tiny["patch"] === null && typeof tiny["note"] === "string" }, detail: j["colors"] };
    });
    await step(c, "+0.3 EV does not trip the guard, on the same patch", async () => {
      const j = await pass({ exposure: 0.3 });
      return { checks: { "not undone": j["undone"] === undefined, "same patch": same(regionOf(j).patch, patch) }, detail: { drift: driftOf(j), lab: regionOf(j).lab } };
    });
    await step(c, "a strong color change is undone", async () => {
      const before = await settingsOf(c, raw);
      const j = await pass({ temperature: 3000, tint: 60 });
      const undone = j["undone"] as { limit?: string; reason?: string } | undefined;
      return { checks: { "undone for the region": undone?.limit === "region" && String(undone.reason).includes("max_delta_e"), "settings as before the pass": differing(before, await settingsOf(c, raw)).length === 0 }, detail: { undone, applied: j["applied"], differ: differing(before, await settingsOf(c, raw)) } };
    });
    await step(c, "the patch is chosen again after a lens profile switch, and the drift goes on", async () => {
      const on = start["LensProfileEnable"] === 1 ? 0 : 1;
      const switched = await pass({ "lens.profile_enable": on });
      const next = await pass({ exposure: 0.05 });
      const [a, b] = [driftOf(switched)?.color ?? NaN, driftOf(next)?.color ?? NaN];
      return { checks: { "neither pass undone": switched["undone"] === undefined && next["undone"] === undefined, "drift within 1 of before": Math.abs(a - b) < 1 }, detail: { profile: on, drift: [driftOf(switched), driftOf(next)], patches: [regionOf(switched).patch, regionOf(next).patch] } };
    });
  } finally {
    await step(c, "the session's revert puts the photo back", async () => {
      const ended = await call(c.tools, "lr_end_session", { session_id, outcome: "revert" });
      const differ = differing(start, await settingsOf(c, raw));
      return { checks: { "settings as at the start": differ.length === 0 }, detail: { ended: ended["outcome"] ?? ended["code"], differ } };
    });
  }
  await step(c, "lr_get_photo_stats reads one color on two photos", async () => {
    const j = answered(await call(c.tools, "lr_get_photo_stats", { uuids: [raw, jpeg], color_boxes: [raw, jpeg].map((uuid) => ({ uuid, box: BOX })) }));
    const colors = (j["photos"] as Json[]).map((p) => p["color"] as Json | undefined);
    return { checks: { "both read": colors.every((x) => x?.["lab"] !== undefined), "the second compared with the first": colors[1]?.["delta_e_00"] !== undefined }, detail: colors };
  });
}
