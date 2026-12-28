// What the engine and Lightroom are doing right now (GitHub issue #402; hot reload is left to #260):
// for a call that answers `pending` (deadline.ts) and for lr_get_write_status. It asks Lightroom nothing, so it answers at
// once with Lightroom closed or busy. Names of tools and bridge commands only: no photo, file or folder names.
//
// `running`, not a queue: the plugin starts each command in a task of its own [handle: plugin\LrC-AVG.lrplugin\Sockets.lua,
// LrTasks.startAsyncTask per command], so what is sent and not answered is being worked on, or waits for Lightroom itself.

import type { BridgeClient } from "../bridge/index.js";
import { lightroomState } from "../hud/extras.js";

/** The HUD's own updates are not work on photos. */
const OWN = new Set(["hud_update", "hud_deck"]);

export type Activity = {
  /** connected; not_answering: connected, but silent for some seconds, as while a dialog or menu is open; not_connected. */
  lightroom: "connected" | "not_answering" | "not_connected";
  running: Array<{ command: string; seconds: number }>;
};

const STATES = { connected: "connected", waiting: "not_answering", down: "not_connected" } as const;

export function activityOf(client: Pick<BridgeClient, "getState" | "pluginPaused" | "running">): Activity {
  return {
    lightroom: STATES[lightroomState(client)],
    running: client.running().filter((c) => !OWN.has(c.command)).map((c) => ({ command: c.command, seconds: Math.round(c.ms / 1000) })),
  };
}

/** One sentence for the user, for a call that has run `seconds`. */
export function activityText(a: Activity, seconds: number): string {
  if (a.lightroom === "not_connected") return `After ${seconds} s, Lightroom is not connected: it is closed, restarting, or its plugin is off.`;
  if (a.lightroom === "not_answering") return `After ${seconds} s, Lightroom is not answering: it is busy, or a dialog or menu is open there. Ask the user to look.`;
  const longest = a.running[0];
  return longest ? `Lightroom is still working on this: ${longest.command}, for ${longest.seconds} s so far (${seconds} s for the whole call).` : `LrC-AVG is still working on this, ${seconds} s so far; Lightroom has nothing to do for it at the moment.`;
}
