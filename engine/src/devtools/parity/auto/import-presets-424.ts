// Issue #424, presets at import: whether an import puts a preset on at the strength it was last used at, and whether
// lr_update_ai_settings computes a preset's AI masks right after the import, before any export or render (which may compute
// them itself [handle: docs\reports\phase11\IMPORT-FILES-411-353.md, "Run 2"]). Either answer is a good one: the check fails
// only when it cannot tell, or when the update computes nothing.

import { aiPreset, difference, digestsIn } from "../../import-files-check.js";
import type { Json } from "../../library-check.js";
import { choosePresets, PLAIN_SLIDER } from "../../smallitems-check.js";
import type { Kit, ParityCheck } from "../check.js";
import { RAW } from "../lab.js";

const USED_AT = 40;
/** How far a slider's share of the preset's value may lie from 1 or from USED_AT [inference]. */
const NEAR = 0.1;

/** The strength a photo got the preset at, from its plain sliders: as saved, as last used, or neither. */
export function strengthAt(preset: Json, photo: Json, usedAt: number): { came_on: "as saved" | "as last used" | "unclear"; shares: Record<string, number> } {
  const shares = Object.fromEntries(
    Object.entries(preset).filter((e): e is [string, number] => PLAIN_SLIDER.test(e[0]) && typeof e[1] === "number" && Math.abs(e[1]) >= 5).map(([k, v]) => [k, Math.round((Number(photo[k] ?? 0) / v) * 100) / 100]),
  );
  const all = (want: number): boolean => Object.values(shares).length > 0 && Object.values(shares).every((s) => Math.abs(s - want) <= NEAR);
  return { came_on: all(1) ? "as saved" : all(usedAt / 100) ? "as last used" : "unclear", shares };
}

const canonical = async (kit: Kit, uuid: string): Promise<Json> => kit.map.fromSdk(await kit.lab.settings(uuid)).settings;

async function strength(kit: Kit): Promise<void> {
  const used = (await kit.photos([RAW]))[0]!.uuid;
  const apply = async (preset_uuid: string, amount: number): Promise<string | undefined> =>
    ((await kit.call("lr_apply_preset", { preset_uuid, uuids: [used], amount }))["applied"] as Array<{ amount?: { effect?: string } }> | undefined)?.[0]?.amount?.effect;
  await kit.step(`a preset last used at ${USED_AT} percent, then given at import`, async () => {
    const tried: Json[] = [];
    for (const preset of await choosePresets(kit.tools)) {
      const effect = await apply(preset.uuid, USED_AT);
      try {
        tried.push({ preset: preset.name, effect });
        if (effect !== "scaled") continue; // this one has no strength to carry over
        const saved = ((await kit.call("lr_get_preset", { preset_uuid: preset.uuid }))["settings"] as Json | undefined) ?? {};
        const uuid = (await kit.photos([RAW], { develop_preset: preset.uuid }))[0]!.uuid;
        const seen = strengthAt(saved, await canonical(kit, uuid), USED_AT);
        kit.finding("the strength at import", { preset: preset.name, last_used_at: USED_AT, ...seen });
        return { checks: { "the answer is clear": seen.came_on !== "unclear" }, detail: { tried, ...seen } };
      } finally {
        await apply(preset.uuid, 100); // so that the preset is not left at another strength
      }
    }
    return { checks: { "a preset that Lightroom scales was found": false }, detail: { tried } };
  });
}

async function aiMasks(kit: Kit): Promise<void> {
  await kit.step("lr_update_ai_settings right after an import with an AI preset", async () => {
    const preset = await aiPreset(kit);
    if (!preset) return { checks: { "Lightroom has a preset with AI masks": false }, detail: null };
    const bare = (await kit.photos([RAW]))[0]!.uuid;
    const uuid = (await kit.photos([RAW], { develop_preset: preset.uuid }))[0]!.uuid;
    const digests = async (): Promise<string[]> => digestsIn(await kit.lab.settings(uuid));
    const before = await digests();
    const started = performance.now();
    const updated = await kit.call("lr_update_ai_settings", { uuids: [uuid] });
    const ms = Math.round(performance.now() - started);
    const after = await digests();
    // Only now: a render may compute the masks itself.
    const effect = await difference(await kit.lab.render(bare, "without-preset"), await kit.lab.render(uuid, "with-preset"));
    const computed = after.length > 0 && after.every((d) => d !== "");
    kit.finding("AI masks after lr_update_ai_settings", { preset: preset.name, computed, ms });
    return {
      checks: { "the preset's masks are on the photo": before.length > 0, "the import had not computed them": before.every((d) => d === ""), "the update computed them": computed },
      detail: { preset, before, after, updated, ms, difference_with_and_without: effect },
    };
  });
}

export const check: ParityCheck = {
  title: "presets at import: the strength they come on at, and their AI masks after an update",
  issues: [424, 353],
  run: async (kit) => {
    await strength(kit);
    await aiMasks(kit);
  },
};
