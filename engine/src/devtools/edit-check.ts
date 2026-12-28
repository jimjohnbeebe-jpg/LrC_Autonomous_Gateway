// What the steps files of `npm run edit:check` share (edit-check-cli.ts runs them; edit-check-<check>.ts has the steps).

import type { BridgeClient } from "../bridge/index.js";
import type { ParamMap } from "../params/index.js";
import type { Json, StepLog } from "./library-check.js";

export type EditCheck = StepLog & { client: BridgeClient; map: ParamMap; stamp: string; /** The imported copies of SOURCES, in that order. */ uuids: string[] };
export type EditSteps = { SOURCES: readonly string[]; run: (c: EditCheck) => Promise<void> };

/** `j`, unless the tool refused: then the step fails with what it said. */
export function answered(j: Json): Json {
  if (typeof j["code"] === "string") throw new Error(`${j["code"]}: ${String(j["message"])}`);
  return j;
}

/** The photo's settings as the plugin gives them. */
export const settingsOf = async (c: Pick<EditCheck, "client">, uuid: string): Promise<Json> => (await c.client.request("get_settings", { photo_uuid: uuid })).settings as Json;

const QUIET_MS = 1500;
const POLL_MS = 300;
const LONGEST_MS = 20_000;

/**
 * Opens the photo in Develop and reads its settings once Lightroom has finished with them. On a photo's first change in Develop
 * FilterList, Look, Temperature and Tint can change besides [handle: docs\reports\phase11\REGION-COLOR-420.md, run 1]. So one small change is made and taken back first, then the settings must
 * hold for QUIET_MS. A start read earlier would blame a revert for them.
 */
export async function openedSettings(c: Pick<EditCheck, "client">, uuid: string): Promise<Json> {
  await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
  const exposure = Number((await settingsOf(c, uuid))["Exposure2012"] ?? 0);
  for (const value of [exposure + 0.05, exposure]) await c.client.request("apply_settings", { photo_uuid: uuid, settings: { Exposure2012: value }, history_name: "AVG check first change" }, { timeoutMs: 60_000 });
  const began = performance.now();
  let last = await settingsOf(c, uuid);
  for (let since = began; performance.now() - since < QUIET_MS; ) {
    if (performance.now() - began > LONGEST_MS) throw new Error("the photo's settings did not come to rest in 20 s");
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const now = await settingsOf(c, uuid);
    if (differing(last, now).length > 0) since = performance.now();
    last = now;
  }
  return last;
}

/** What each of `keys` was and is, for the results file. */
export const wasIs = (keys: readonly string[], was: Json, is: Json): Json => Object.fromEntries(keys.map((k) => [k, { was: was[k] ?? null, is: is[k] ?? null }]));

/** The keys of `a` and `b` that differ, by JSON. */
export const differing = (a: Json, b: Json): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
