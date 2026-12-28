// `npm run edit:check -- color-match` (issue #427): lr_match_color on a raw and its camera JPEG, whose saturation is first turned
// down. The most colorful of nine places is found on the raw, the JPEG is matched to it, and its snapshot takes the match off.
// Report: docs\reports\phase11\COLOR-MATCH-427.md.

import type { Lab } from "../metrics/index.js";
import { answered, differing, openedSettings, settingsOf, wasIs, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80093.jpg"] as const;
const PLACES = [0.15, 0.42, 0.7].flatMap((y) => [0.15, 0.42, 0.7].map((x) => ({ x, y, w: 0.15, h: 0.15 })));
const MAX_RENDERS = 6;

/** Nine places of the photo with the chroma measured in each, the most colorful first. */
export async function colorfulPlaces(tools: EditCheck["tools"], uuid: string): Promise<Array<{ box: (typeof PLACES)[number]; chroma: number }>> {
  const seen: Array<{ box: (typeof PLACES)[number]; chroma: number }> = [];
  for (const box of PLACES) {
    const j = answered(await call(tools, "lr_get_photo_stats", { uuids: [uuid], color_boxes: [{ uuid, box }] }));
    const lab = ((j["photos"] as Json[])[0]?.["color"] as { lab: Lab } | undefined)?.lab;
    if (lab) seen.push({ box, chroma: Math.round(Math.hypot(lab.a, lab.b) * 10) / 10 });
  }
  return seen.sort((a, b) => b.chroma - a.chroma);
}

export async function run(c: EditCheck): Promise<void> {
  const [raw, jpeg] = c.uuids as [string, string];
  await openedSettings(c, jpeg);
  await c.client.request("apply_settings", { photo_uuid: jpeg, settings: { Saturation: -35 }, history_name: "AVG check less color" }, { timeoutMs: 60_000 });
  const start = await settingsOf(c, jpeg);
  let box: (typeof PLACES)[number] | undefined;
  await step(c, "a colorful place on the raw", async () => {
    const seen = await colorfulPlaces(c.tools, raw);
    const best = seen[0];
    box = best?.box;
    return { checks: { "chroma at least 15": (best?.chroma ?? 0) >= 15 }, detail: seen };
  });
  if (!box) return;
  const place = box;
  let snapshot = "";
  await step(c, "the JPEG's color is brought closer to the raw's", async () => {
    const j = answered(await call(c.tools, "lr_match_color", { reference: { uuid: raw, box: place }, photos: [{ uuid: jpeg, box: place }], max_renders: MAX_RENDERS }));
    const p = ((j["photos"] as Json[])[0] ?? {}) as Json;
    const d = p["difference"] as { before: number; after: number | null } | undefined;
    snapshot = (p["snapshot"] as { id: string } | undefined)?.id ?? "";
    const swatches = ((await settingsOf(c, jpeg))["PointColors"] as unknown[] | undefined) ?? [];
    return {
      checks: { "matched or closer": p["status"] === "matched" || p["status"] === "closer", "difference shrank": d !== undefined && d.after !== null && d.after < d.before, [`at most ${MAX_RENDERS} renders`]: Number(p["renders"]) <= MAX_RENDERS, "one swatch stored": swatches.length === 1 },
      detail: { ...p, swatches, failed: j["failed"] },
    };
  });
  await step(c, "one snapshot only, and it puts the photo back", async () => {
    const j = answered(await call(c.tools, "lr_list_snapshots", { uuid: jpeg }));
    const names = (j["snapshots"] as Array<{ name: string }>).map((s) => s.name).filter((n) => n.startsWith("AVG pre-color-match"));
    answered(await call(c.tools, "lr_apply_snapshot", { uuid: jpeg, snapshot_id: snapshot, confirm: true }));
    const now = await settingsOf(c, jpeg);
    const differ = differing(start, now);
    return { checks: { "one snapshot": names.length === 1, "settings as before the match": differ.length === 0 }, detail: { names, differ: wasIs(differ, start, now) } };
  });
}
