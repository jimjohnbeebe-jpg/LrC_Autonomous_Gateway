// A photo's settings before and after a step that must not change them, for the unattended checks. Compared value by value:
// the plugin's JSON lists a table's keys in the order Lua's pairs gives them, which differs between two equal tables
// [handle: Json.lua Json.encode; two tables of the same 300 keys filled in opposite orders gave two texts, 2026-12-28].

import type { BridgeClient } from "../bridge/index.js";
import { differingSettings } from "../params/index.js";
import type { Json } from "./library-check.js";

const QUIET_MS = 1500;
const POLL_MS = 300;
const LONGEST_MS = 20_000;

export const readSettings = async (client: BridgeClient, uuid: string): Promise<Json> => (await client.request("get_settings", { photo_uuid: uuid })).settings as Json;

/** Each setting that differs, with both values; `{}` when none does. */
export const changedSettings = (was: Json, is: Json): Record<string, { was: unknown; is: unknown }> =>
  Object.fromEntries(differingSettings(was, is).map((k) => [k, { was: was[k] ?? null, is: is[k] ?? null }]));

/** The settings once they have held still for QUIET_MS. */
export async function settledSettings(client: BridgeClient, uuid: string, wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))): Promise<Json> {
  let last = await readSettings(client, uuid);
  for (let quiet = 0, all = 0; quiet < QUIET_MS; quiet += POLL_MS, all += POLL_MS) {
    if (all > LONGEST_MS) throw new Error("the photo's settings did not come to rest in 20 s");
    await wait(POLL_MS);
    const now = await readSettings(client, uuid);
    if (differingSettings(last, now).length > 0) quiet = -POLL_MS;
    last = now;
  }
  return last;
}

/**
 * Makes a photo's first change in Develop and takes it back, then waits until the settings hold: on a fresh import Lightroom
 * fills some in then (white balance among them) [handle: docs\reports\phase11\REGION-COLOR-420.md, run 1, on lane B's branch
 * phase-11/region-color-420-421, whose edit-check.ts does the same].
 */
export async function firstChange(client: BridgeClient, uuid: string): Promise<void> {
  await client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
  const exposure = Number((await readSettings(client, uuid))["Exposure2012"] ?? 0);
  for (const value of [exposure + 0.05, exposure]) await client.request("apply_settings", { photo_uuid: uuid, settings: { Exposure2012: value }, history_name: "AVG check first change" }, { timeoutMs: 60_000 });
  await settledSettings(client, uuid);
}
