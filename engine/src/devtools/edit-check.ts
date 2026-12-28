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

/** The keys of `a` and `b` that differ, by JSON. */
export const differing = (a: Json, b: Json): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
