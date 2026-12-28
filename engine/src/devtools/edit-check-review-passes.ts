// `npm run edit:check -- review-passes` (issue #407): an edit with a crop looked back through, during it and after it, and two
// passes mixed into a new one, on a real raw. Report: docs\reports\phase11\REVIEW-PASSES-407.md.

import { answered, differing, settingsOf, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF"] as const;
const COLOR = ["Temperature", "Tint", "Saturation", "Vibrance"];
const TONE = ["Exposure2012", "Contrast2012", "Shadows2012"];

const pick = (settings: Json, keys: readonly string[]): Json => Object.fromEntries(keys.map((k) => [k, settings[k]]));
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const versionsOf = (j: Json): Json[] => j["versions"] as Json[];

export async function run(c: EditCheck): Promise<void> {
  const [raw] = c.uuids as [string];
  await c.client.request("select_photo", { uuid: raw, in_develop: true }, { timeoutMs: 60_000 });
  const start = await settingsOf(c, raw);
  const begun = answered(await call(c.tools, "lr_begin_session", { return_image: "none", max_passes: 8, guardrails: { clip_high_pct: 100, clip_low_pct: 100 } }));
  const session_id = begun["session_id"] as string;
  const hashes: unknown[] = [begun["preview_hash"]];
  const pass = async (tool: string, args: Json): Promise<Json> => {
    const j = answered(await call(c.tools, tool, { session_id, rationale: "edit check", return_image: "none", ...args }));
    hashes.push(j["preview_hash"]);
    return j;
  };
  const after: Json[] = [];
  let ended = false;
  try {
    await step(c, "three passes and a crop, then every version with the picture of its pass", async () => {
      await pass("lr_step", { settings: { temperature: 800, tint: 10, saturation: 15, exposure: 0.2 } });
      after.push(await settingsOf(c, raw));
      await pass("lr_step", { settings: { temperature: -600, saturation: -20, exposure: 0.3, contrast: 15 } });
      after.push(await settingsOf(c, raw));
      await pass("lr_step", { settings: { shadows: 30, exposure: -0.4 } });
      await pass("lr_crop", { box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } });
      const j = answered(await call(c.tools, "lr_review_renders", {}));
      const shown = versionsOf(j);
      return {
        checks: { "original and passes 0-4": same(shown.map((v) => v["pass"]), ["original", 0, 1, 2, 3, 4]), "each picture is its pass's": same(shown.slice(1).map((v) => v["preview_hash"]), hashes), "the crop is marked": String(shown.at(-1)?.["label"]).includes("cropped"), "nothing missing": j["missing"] === undefined },
        detail: shown.map((v) => ({ label: v["label"], hash: v["preview_hash"] })),
      };
    });
    await step(c, "one part of the photo in the versions before and after the crop", async () => {
      const j = answered(await call(c.tools, "lr_review_renders", { versions: [{ pass: 3 }, { pass: 4 }], region: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } }));
      const px = versionsOf(j).map((v) => v["region_px"] as { width: number; height: number });
      const ratio = px.map((p) => p.width / p.height);
      return { checks: { "both shown": px.length === 2, "the same shape": Math.abs((ratio[0] ?? 0) - (ratio[1] ?? 9)) < 0.03 }, detail: px };
    });
    await step(c, "the color of pass 1 and the tone of pass 2 in one pass", async () => {
      const j = await pass("lr_step", { from_passes: [{ pass: 1, take: ["color"] }, { pass: 2, take: ["tone"] }] });
      const now = await settingsOf(c, raw);
      const [one, two] = after as [Json, Json];
      return {
        checks: { "color as after pass 1": same(pick(now, COLOR), pick(one, COLOR)), "tone as after pass 2": same(pick(now, TONE), pick(two, TONE)), "one History step": (j["history_names"] as unknown[]).length === 1, "the crop stayed": String(j["not_mixed"]).includes("crop") },
        detail: { now: pick(now, [...COLOR, ...TONE]), color_from: pick(one, COLOR), tone_from: pick(two, TONE), mixed_from: j["mixed_from"] },
      };
    });
  } finally {
    await step(c, "the session's revert puts the photo back", async () => {
      const out = await call(c.tools, "lr_end_session", { session_id, outcome: "revert" });
      ended = out["code"] === undefined;
      const differ = differing(start, await settingsOf(c, raw));
      return { checks: { "settings as at the start": differ.length === 0 }, detail: { ended: out["outcome"] ?? out["code"], differ } };
    });
  }
  await step(c, "the ended session can still be looked at", async () => {
    const j = answered(await call(c.tools, "lr_review_renders", { versions: [{ pass: "original" }, { pass: "latest" }] }));
    return { checks: { ended, "two versions": versionsOf(j).length === 2, "said to be over": j["session_open"] === false }, detail: versionsOf(j).map((v) => v["label"]) };
  });
}
