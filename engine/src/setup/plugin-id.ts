// The repo's plugin is the development copy, added in Plug-in Manager from plugin\LrC-AVG.lrplugin; the
// setup ships the same files under the product's ID and name. Lightroom keeps its enabled/disabled
// state by plugin ID, so a dev copy that is disabled or removed must not share the ID of the installed
// one: with one shared ID, the installed plugin came up disabled in Jim's run 1 [handle: Jim, 2026-10-17,
// "When viewed in Plugin Manager it showed as disabled"; AgSdkPluginLoader_disabledPluginIDs in his
// "Lightroom Classic CC 7 Preferences.agprefs" holds IDs, e.g. com.macphun.exportLuminarNeoPlugin].

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const DEV_ID = "com.lrcavg.gateway.dev";
export const PRODUCT_ID = "com.lrcavg.gateway";
export const DEV_NAME = "LrC-AVG (dev)";
export const PRODUCT_NAME = "LrC-AVG (Autonomous Vision Gateway)";

function swapOnce(file: string, s: string, from: string, to: string): string {
  const parts = s.split(from);
  if (parts.length !== 2) throw new Error(`${file}: expected ${from} exactly once, found ${parts.length - 1}`);
  return parts.join(to);
}

/** The Metadata panel view (issue #403) names the plugin's fields by its ID; throws as productInfoLua does. */
const productPanelLua = (text: string): string => swapOnce("MetadataPanel.lua", text, `"${DEV_ID}.*"`, `"${PRODUCT_ID}.*"`);

/** Turns the plugin folder `dir`, a staged copy of the repo's, into the product's. */
export function makeProductPlugin(dir: string): void {
  for (const [file, product] of [["Info.lua", productInfoLua], ["MetadataPanel.lua", productPanelLua]] as const) {
    const at = path.join(dir, file);
    writeFileSync(at, product(readFileSync(at, "utf8")));
  }
}

/** Info.lua text with the dev ID and name turned into the product's; throws unless each occurs exactly once. */
export function productInfoLua(text: string): string {
  const swap = (s: string, from: string, to: string): string => swapOnce("Info.lua", s, from, to);
  return swap(swap(text, `LrToolkitIdentifier = '${DEV_ID}'`, `LrToolkitIdentifier = '${PRODUCT_ID}'`), `LrPluginName = "${DEV_NAME}"`, `LrPluginName = "${PRODUCT_NAME}"`);
}
