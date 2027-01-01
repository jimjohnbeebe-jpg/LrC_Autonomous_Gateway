// Approved catalogs (GitHub issue #354): the user may list, on the Plug-in Manager page, the catalogs LrC-AVG may change. The
// plugin holds the list and refuses every changing command in another catalog (CatalogGuard.lua). Here a call of a tool that
// can change something asks once, when it has the bridge, so that it is refused whole and not photo by photo.

import type { BridgeClient, CatalogGuardState } from "../bridge/index.js";
import { callChanges } from "./call-context.js";
import { ToolError } from "./errors.js";

export const GUARD_HOW = "Lightroom: File > Plug-in Manager > LrC-AVG > Approved catalogs (only the user can change it)";

/** The list as the plugin has it now; null when the bridge is down or the plugin is older and has none. */
async function readGuard(client: BridgeClient): Promise<CatalogGuardState | null> {
  if (client.getState() !== "connected" || client.hello()?.catalog_guard !== true) return null;
  return client.request("catalog_guard", {});
}

/** Throws CATALOG_NOT_ALLOWED when the open catalog is not approved. */
export async function refuseCatalog(client: BridgeClient): Promise<void> {
  const g = await readGuard(client);
  if (!g || g.allowed) return;
  const why = g.problem !== undefined ? `the list of approved catalogs cannot be used: ${g.problem}` : `LrC-AVG may change only ${g.catalogs.join(", ")}`;
  throw new ToolError(
    "CATALOG_NOT_ALLOWED",
    `Nothing was changed. The catalog open in Lightroom is ${g.path ?? "unknown"}, and ${why}. Tools that only read work. Tell the user; the list is in ${GUARD_HOW}.`,
    false,
    { open_catalog: g.path ?? null, approved: g.catalogs },
  );
}

/** Calls that ask nothing up front: lr_end_session must be able to abandon a session; what it writes the plugin still checks. */
const UNASKED = new Set(["lr_end_session"]);

/** `ensureBridge` with the question after it, for a call of a tool that can change something. */
export function guardedBridge(client: BridgeClient, ensureBridge: (waitMs?: number) => Promise<void>): (waitMs?: number) => Promise<void> {
  return async (waitMs) => {
    await ensureBridge(waitMs);
    const tool = callChanges();
    if (tool !== null && !UNASKED.has(tool)) await refuseCatalog(client);
  };
}

/** What lr_help and lr_get_catalog_info say about the list. */
export function describeGuard(g: CatalogGuardState | null | undefined): Record<string, unknown> {
  if (!g) return { known: false, note: "Not read: lr_help does not connect to Lightroom, so before the first other call it cannot know. lr_get_catalog_info connects and says it; when it too says this, the plugin is older and has no list, or gave no answer. No fault by itself.", switch: GUARD_HOW };
  return {
    known: true,
    limited: g.limited,
    open_catalog_approved: g.allowed,
    ...(g.limited ? { approved: g.catalogs } : {}),
    ...(g.problem !== undefined ? { problem: g.problem } : {}),
    ...(g.allowed ? {} : { note: "The tools that change something are refused in this catalog; the others work. Tell the user when they ask for a change." }),
    switch: GUARD_HOW,
  };
}

/** How long lr_help waits for Lightroom before it says the list is not known [inference: the figure]. */
export const HELP_WAIT_MS = 1500;

/** For lr_help, which connects to nothing: the list if Lightroom happens to be connected and answers soon. */
export async function guardForHelp(client: BridgeClient): Promise<Record<string, unknown>> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), HELP_WAIT_MS)));
  try {
    return describeGuard(await Promise.race([readGuard(client).catch(() => null), late]));
  } finally {
    clearTimeout(timer);
  }
}
