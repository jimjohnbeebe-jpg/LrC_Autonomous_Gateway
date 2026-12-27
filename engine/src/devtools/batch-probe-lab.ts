// What `npm run batch:probe` (batch-probe.ts, GitHub issue #347) does in Lightroom, one photo or one command at a
// time: copies, settings, the mask table, renders, a darkened Sky mask and the plugin's batch_probe.

import { writeFileSync } from "node:fs";
import path from "node:path";
import type { BridgeClient, CommandPayloads } from "../bridge/index.js";
import { PREVIEW_QUALITY } from "../mcp/tools-shared.js";
import { computed, correctionIds, firstComponent, named, readTable, storedSliders, tableSettings, type Correction, type ParamMap, type SdkSettings } from "../params/index.js";
import { newCorrection } from "../params/mask-ops.js";
import type { PreviewService } from "../preview/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { footprint, withPings, type Pinged } from "./batch-probe-measure.js";

export type Json = Record<string, unknown>;
export type Deps = { client: BridgeClient; previews: PreviewService; map: ParamMap; out: string; stamp: string; say: (l: string) => void };
export type Batch = CommandPayloads["batch_probe"];

export const HISTORY = "AVG batch probe";
export const DARK = "AVG dark sky";
const LONG_EDGE = 1024;
/** How long an AI mask may take to compute, and a batch command may take to answer [inference]. */
export const COMPUTE_MS = 120_000;
export const BATCH_MS = 180_000;
const timeout = { timeoutMs: WRITE_TIMEOUT_MS };
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function lab(d: Deps) {
  const { client, map } = d;
  const settings = async (uuid: string): Promise<SdkSettings> => (await client.request("get_settings", { photo_uuid: uuid }, timeout)).settings;
  const apply = async (uuid: string, table: Record<string, unknown>): Promise<void> => {
    await client.request("apply_settings", { photo_uuid: uuid, settings: table, history_name: HISTORY }, timeout);
  };
  const render = async (uuid: string, name: string): Promise<Buffer> => {
    const { jpeg } = await d.previews.render({ longEdge: LONG_EDGE, quality: PREVIEW_QUALITY, photoUuid: uuid });
    writeFileSync(path.join(d.out, `${name}.jpg`), jpeg);
    return jpeg;
  };
  const ping = (): Promise<unknown> => client.request("ping", {}, { timeoutMs: 5000 });
  return {
    settings,
    apply,
    render,
    ping,
    table: async (uuid: string): Promise<Correction[]> => readTable(await settings(uuid)),
    copy: async (uuid: string, copy_name: string): Promise<string> => {
      const { copy, status } = await client.request("copy_photo", { photo_uuid: uuid, copy_name }, timeout);
      if (status !== "copied" || copy?.uuid === undefined || copy.uuid === uuid) throw new Error(`no virtual copy was made (${status})`);
      return copy.uuid;
    },
    /** Plain settings in Lightroom's own keys, for a photo of the same process version and pipeline as `uuid`. */
    plain: async (uuid: string, canonical: Record<string, number>): Promise<Record<string, unknown>> => {
      const view = map.fromSdk(await settings(uuid));
      return map.toSdk(canonical, { processVersion: view.process_version, pipeline: view.pipeline });
    },
    /** A Sky mask entry not yet computed, as lr_create_mask writes it, added to the photo's table. */
    addEntry: async (uuid: string, kind: "sky" | "linear", name: string): Promise<string> => {
      const now = readTable(await settings(uuid));
      const geometry = kind === "linear" ? { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.9 } } : {};
      const entry = newCorrection(kind, name, geometry, null, {}, now);
      await apply(uuid, tableSettings([...now, entry], false));
      return correctionIds(readTable(await settings(uuid))).at(-1) ?? "";
    },
    batch: (payload: Batch, timeoutMs = BATCH_MS): Promise<Pinged<Awaited<ReturnType<typeof client.request<"batch_probe">>>>> =>
      withPings(ping, () => client.request("batch_probe", payload, { timeoutMs })),
  };
}
export type Lab = ReturnType<typeof lab>;

/** The table once mask `id` has computed, read every second for COMPUTE_MS; null when it has not. */
export async function waitComputed(l: Lab, uuid: string, id: string): Promise<Correction[] | null> {
  const t0 = performance.now();
  for (;;) {
    const entries = await l.table(uuid);
    if (computed(firstComponent(entries, id) ?? {})) return entries;
    if (performance.now() - t0 >= COMPUTE_MS) return null;
    await sleep(1000);
  }
}

/** A Sky or Subject mask through LrDevelopController (create_ai_mask_dc); its id once computed, or null when Lightroom made none. */
async function makeMask(d: Deps, l: Lab, uuid: string, subtype: "sky" | "subject"): Promise<string | null> {
  await d.client.request("select_photo", { uuid, in_develop: true }, timeout);
  const made = await d.client.request("create_ai_mask_dc", { target_uuid: uuid, subtype }, { timeoutMs: 40_000 });
  const id = made.new_ids[0];
  return id !== undefined && (await waitComputed(l, uuid, id)) ? id : null;
}

/** The photo given a Sky mask darkened by 3 EV: where its own sky is, seen in two renders. */
export async function darkSky(d: Deps, l: Lab, uuid: string, label: string): Promise<{ footprint: Uint8Array }> {
  const before = await l.render(uuid, `${label}-before`);
  const id = await makeMask(d, l, uuid, "sky");
  if (id === null) throw new Error(`Lightroom made no computed Sky mask on ${label}`);
  await l.apply(uuid, tableSettings(named(await l.table(uuid), id, DARK, storedSliders({ "local.exposure": -3 })), false));
  return { footprint: await footprint(before, await l.render(uuid, `${label}-dark-sky`)) };
}

/** Photo A's two masks: the darkened sky and a subject with no adjustment. */
export async function sourceMasks(d: Deps, l: Lab, uuid: string): Promise<{ footprint: Uint8Array; entries: Correction[]; subject: boolean }> {
  const { footprint: sky } = await darkSky(d, l, uuid, "A");
  const subject = await makeMask(d, l, uuid, "subject");
  return { footprint: sky, entries: await l.table(uuid), subject: subject !== null };
}
