// The features that need a newer Lightroom Classic than the plugin's minimum, 13.0 (issue #394), once: tools-shared.ts
// run() refuses with it before anything is sent, server.ts leaves whole tools out of tools/list with it, and
// lr_get_catalog_info `features` reports it. tests\sdk-coverage.test.ts holds the versions to Adobe's (docs\sdk) and to
// docs\SDK_COVERAGE.md; tests\sdk-version-gate.test.ts holds the plugin's own gates (Needs.lua) to it. Those stay: they
// decide when the version cannot be read, and for what only the photo can tell (`also`).

import { lrcOlderThan } from "../bridge/index.js";
import { featureUnavailable, type LightroomVersions } from "./errors.js";

export type LrcFeature = {
  /** As the plugin's gate names it. */
  name: string;
  /** The first Lightroom Classic with it, "major.minor". */
  since: string;
  /** The SDK calls it needs, by their names in docs\sdk; none: a setting, a key or a call's new part, with its own handle. */
  calls?: readonly string[];
  /** What is refused on an older Lightroom: the whole tool (also left out of tools/list), or these arguments of it. */
  tools: Readonly<Record<string, true | readonly string[]>>;
  /** Where else it is used, told but not refused here. */
  also?: string;
};

const dev = (...names: string[]): string[] => names.map((n) => `LrDevelopController.${n}`);
const SWATCH_CALLS = dev("getSelectedPointColorSwatchIndex", "selectPointColorSwatch", "addPointColorSwatch", "updateSelectedPointColorSwatch", "deletePointColorSwatch");

export const LRC_FEATURES: readonly LrcFeature[] = [
  // Metadata keys, not calls [handle: API Reference\modules\LrPhoto.html, SDK 16.1, setRawMetadata, "13.2"].
  { name: "Accessibility text", since: "13.2", tools: { lr_set_iptc: ["alt_text", "extended_description"] }, also: "lr_get_metadata" },
  { name: "Mask Point Color", since: "13.2", calls: SWATCH_CALLS, tools: { lr_edit_mask: ["point_colors"] } },
  { name: "Point Color", since: "13.2", calls: SWATCH_CALLS, tools: { lr_edit_point_colors: true, lr_match_color: true } },
  { name: "Lens Blur", since: "13.3", calls: dev("getSelectedLensBlurBokeh", "setLensBlurBokeh"), tools: { lr_set_lens_blur: true } },
  // Not refused in lr_create_mask: sky, subject and background have a second route on 11.0 calls (session\ai-masks.ts).
  { name: "Computing an AI mask", since: "13.3", calls: ["photo:updateAISettings"], tools: { lr_update_ai_settings: true, lr_create_mask_batch: true }, also: "AI kinds in lr_create_mask and lr_edit_mask, AI masks of a preset in lr_apply_preset" },
  { name: "Deleting empty masks", since: "14.0", calls: ["catalog:deleteAllEmptyMasks"], tools: { lr_delete_empty_masks: true } },
  { name: "The Remove tool's spots", since: "14.1", calls: dev("getAllSpots", "goToRemove", "getSelectedSpotIndex", "setSelectedSpotIndex", "getSelectedSpotParams", "setSelectedSpotParams", "deleteSelectedSpot", "moveSelectedSpot", "setSelectedSpotType", "gotoNextVariation", "gotoPreviousVariation", "refreshSelectedSpot"), tools: { lr_spots: true, lr_spot_variations: true } },
  // lr_compare_edits, lr_inspect_mask: a Lightroom that cannot remove their temporary copies must not make them. With an unreadable version it
  // does, and names the ones left behind.
  { name: "Removing photos from the catalog", since: "14.3", calls: ["LrSelection.removeFromCatalog"], tools: { lr_remove_photos: true, lr_compare_edits: true, lr_inspect_mask: true } },
  // Adobe documents setEnhance from 15.3 only; whether 14.5 to 15.2 have it is [unverified], so the plugin looks (Needs.lua).
  { name: "AI Denoise", since: "14.5", calls: dev("getEnhancePanelState", "setEnhance", "changeDenoiseAmount"), tools: { lr_apply_denoise: true } },
  { name: "Reflection removal", since: "14.5", calls: dev("getReflectionRemovalPanelState", "toggleReflectionRemoval", "changeReflectionRemovalAmount", "changeReflectionRemovalQuality"), tools: { lr_set_reflection_removal: true } },
  { name: "Distracting people removal", since: "14.5", calls: dev("detectDistractingPeople", "applyRemovalOnDetectedDistractingPeople"), tools: { lr_remove_people: true } },
  { name: "Raw Details and Super Resolution", since: "15.3", calls: dev("setEnhance", "getEnhancePanelState"), tools: { lr_set_enhance: true } },
  // The 14 names are in the 16.1 SDK and not in 15.3's [handle: docs\reports\phase11\SDK16-BASELINE.md].
  { name: "Color grading in a mask", since: "16.0", tools: { lr_create_mask: ["grading"], lr_edit_mask: ["grading"] } },
  // Refused in session\mask-amount.ts: a value inside `sliders`, not an argument of its own (issue #426).
  { name: "Glow in a mask", since: "16.0", tools: {}, also: "local.glow of lr_create_mask, lr_edit_mask and lr_create_mask_batch" },
  // Refused by the photo's own keys, not here (params\absent.ts, which has the handle).
  { name: "Glow and Projection", since: "16.0", tools: {}, also: "settings of lr_step, lr_set_develop_settings, lr_compare_edits, looks, checkpoints and lr_sync_series" },
  { name: "Copying AI masks to other photos", since: "16.0", calls: ["catalog:applyDevelopSettings"], tools: {}, also: "lr_sync_series masks" },
  // Adobe gives no release for the two calls; they are in the 16.1 SDK and not in 15.3's [handle: docs\sdk\sdk-16.1.json; GitHub issue #358]. The plugin looks for them.
  { name: "Zooming to fit or fill", since: "16.0", tools: {}, also: "lr_show_photos zoom fit and fill" },
  // photo:needsUpdateAISettings is from 15.3, its list of edits from 16.0 [handle: API Reference\modules\LrPhoto.html, SDK 16.1].
  { name: "The list of AI edits", since: "16.0", tools: {}, also: "lr_update_ai_settings ai_edits" },
  { name: "The Quick Collection", since: "16.1", calls: ["catalog:addToQuickCollection", "catalog:removeFromQuickCollection"], tools: { lr_add_to_collection: ["quick_collection"] } },
  // setViewFilter is older; its showFilterBar argument is from 16.1 [handle: GitHub issue #375, "SDK reference"].
  { name: "Showing or hiding the filter bar", since: "16.1", tools: { lr_set_library_filter: ["show_filter_bar"] } },
];

/** The tools this Lightroom is too old for as a whole; none when its version is not known. */
export function hiddenTools(lrc: string | undefined): Set<string> {
  const old = LRC_FEATURES.filter((f) => lrcOlderThan(lrc, f.since));
  return new Set(old.flatMap((f) => Object.keys(f.tools).filter((t) => f.tools[t] === true)));
}

/** What this call uses that needs a newer Lightroom than 13.0, with the arguments that ask for it (none: the whole tool). */
export function featuresNeeded(tool: string, args: unknown): Array<{ feature: LrcFeature; given: string[] }> {
  const present = args as Record<string, unknown>;
  return LRC_FEATURES.flatMap((feature) => {
    const use = feature.tools[tool];
    if (!use) return [];
    const given = use === true ? [] : use.filter((a) => present[a] !== undefined);
    return use === true || given.length > 0 ? [{ feature, given }] : [];
  });
}

/** Throws FEATURE_UNAVAILABLE when Lightroom is too old for one of `needed`; an unreadable version passes, to the plugin's gate. */
export function refuseUnsupported(tool: string, needed: ReturnType<typeof featuresNeeded>, hello: LightroomVersions): void {
  const missing = needed.find(({ feature }) => lrcOlderThan(hello?.lrc_version, feature.since));
  if (!missing) return;
  const { feature, given } = missing;
  const what = given.length > 0 ? `${given.map((a) => `\`${a}\``).join(" and ")} of ${tool}` : tool;
  const without = given.length > 0 ? ` Leave ${given.length > 1 ? "them" : "it"} out, or the user updates Lightroom.` : "";
  throw featureUnavailable(feature.name, hello, `${what} needs Lightroom Classic ${feature.since} or later. Nothing was sent to Lightroom and nothing was changed.${without}`, { needs: feature.since });
}

/** The tools of a feature, for people: "lr_set_iptc alt_text and extended_description". */
export function toolsText(f: LrcFeature): string {
  const refused = Object.entries(f.tools).map(([tool, use]) => (use === true ? tool : `${tool} ${use.join(" and ")}`));
  return [...refused, ...(f.also ? [f.also] : [])].join("; ");
}

/** lr_get_catalog_info `features`. `looked`: the plugin's rows; a call it looked for and did not find wins over the version (AI Denoise). */
export function featureReport(lrc: string | undefined, looked: ReadonlyArray<{ feature: string; available: boolean; reason?: string | undefined }> = []): Array<{ feature: string; tools: string; available: boolean; reason?: string }> {
  return LRC_FEATURES.map((f) => {
    const missing = looked.find((r) => r.feature === f.name && !r.available);
    const reason = lrcOlderThan(lrc, f.since) ? `needs Lightroom Classic ${f.since} or later; this is ${lrc}` : missing && (missing.reason ?? "the plugin did not find it in this Lightroom");
    return { feature: f.name, tools: toolsText(f), available: !reason, ...(reason ? { reason } : {}) };
  });
}
