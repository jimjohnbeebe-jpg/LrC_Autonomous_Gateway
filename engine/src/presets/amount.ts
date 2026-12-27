// lr_apply_preset's `amount` (issue #357): whether the loaded plugin knows it, and whether Lightroom scaled the preset.
// The SDK reference gives the range, not what a preset without amount support does [handle: API Reference 16.1,
// modules\LrPhoto.html:509], so the photo's settings after the write decide what the user is told.

import type { BridgeClient } from "../bridge/index.js";
import { ToolError, toToolError } from "../mcp/errors.js";

/** Refuses a plugin that would drop the amount and apply at full strength. It asks with a value out of range, so nothing is written. */
export async function requireAmount(client: BridgeClient): Promise<void> {
  try {
    await client.request("apply_preset", { photo_uuid: "", preset_uuid: "", scope: "lightroom", history_name: "", amount: -1 });
  } catch (err) {
    const error = toToolError(err);
    if (error.message.includes("amount must be")) return;
    if (error.code !== "BAD_REQUEST") throw error;
  }
  throw new ToolError("PLUGIN_TOO_OLD", "A preset amount needs a newer LrC-AVG plugin than the one Lightroom runs. Update the plugin and restart Lightroom, or apply the preset without an amount. Nothing was written.", false);
}

export type AmountEffect = { amount: number; effect: "scaled" | "not_scaled" | "unknown"; at_full_strength?: string[] };

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;

/**
 * What the settings show. A setting that moved to the preset's own value was not scaled; one that moved elsewhere, or
 * stayed put at amount 0, was. A setting already at the preset's value, or one Lightroom left alone, says nothing.
 * `at_full_strength` lists the settings that got the preset's own value although others were scaled.
 */
export function amountEffect(amount: number, preset: Record<string, unknown>, before: Record<string, unknown>, after: Record<string, unknown>): AmountEffect {
  if (amount === 100) return { amount, effect: "scaled" }; // the preset's own values are what was asked for (Greptile, PR #393)
  const full: string[] = [];
  let scaled = false;
  for (const [name, own] of Object.entries(preset)) {
    const [was, is] = [before[name], after[name]];
    if (typeof own !== "number" || typeof was !== "number" || typeof is !== "number" || near(was, own)) continue;
    if (near(is, own)) full.push(name);
    else if (amount === 0 ? near(is, was) : !near(is, was)) scaled = true;
  }
  const effect = scaled ? "scaled" : full.length > 0 ? "not_scaled" : "unknown";
  return { amount, effect, ...(scaled && full.length > 0 ? { at_full_strength: full.sort() } : {}) };
}
