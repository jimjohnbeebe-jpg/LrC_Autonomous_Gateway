// What the parity probes share: the plugin's spike command, masks made and pushed, and shapes read from two renders.

import { correctionIds, KIND_LABELS, named, readTable, storedSliders, tableSettings, type Correction, type MaskKind } from "../../params/index.js";
import { newCorrection, type Geometry } from "../../params/mask-ops.js";
import { components } from "../../params/mask-table.js";
import { footprint, GRID, settled, aiParts } from "../batch-probe-measure.js";
import { sleep } from "../batch-probe-lab.js";
import type { Json } from "../library-check.js";
import type { Kit } from "./check.js";

const SLOW = { timeoutMs: 180_000 };
export const RAW = "20260906-_OZ80005.NEF";
export const JPEG = "20260907-_OZ80093.jpg";

/** One op of the plugin's ParityProbe.lua; what Lightroom raised is in `error`. */
export const spike = (kit: Kit, op: string, args: Json = {}): Promise<Json> => kit.client.request("parity_probe", { op, ...args }, SLOW) as Promise<Json>;

/** The photo open in Develop, checked. */
export async function openInDevelop(kit: Kit, uuid: string): Promise<void> {
  await kit.client.request("select_photo", { uuid, in_develop: true }, SLOW);
  await sleep(3000);
  if ((await kit.client.request("get_selection", { max: 1 })).photos[0]?.uuid !== uuid) throw new Error("the photo did not stay open in Develop");
}

/** Adds these masks, with no adjustment, and has Lightroom compute them; their ids, and whether the AI ones computed. */
export async function addMasks(kit: Kit, uuid: string, wanted: ReadonlyArray<{ kind: MaskKind; geometry?: Geometry }>): Promise<Array<{ kind: MaskKind; id: string; computed: boolean }>> {
  const before = await kit.lab.table(uuid);
  const made: Correction[] = [];
  for (const w of wanted) made.push(newCorrection(w.kind, `AVG ${KIND_LABELS[w.kind]}`, w.geometry ?? {}, null, {}, [...before, ...made]));
  await kit.lab.apply(uuid, tableSettings([...before, ...made], false));
  await kit.client.request("update_ai_settings", { photo_uuid: uuid }, SLOW);
  let table = await kit.lab.table(uuid);
  for (let i = 0; i < 90 && !settled(aiParts(table)); i++) {
    await sleep(1000);
    table = await kit.lab.table(uuid);
  }
  const ids = correctionIds(table).slice(before.length);
  return ids.map((id, i) => {
    const entry = table.find((e) => correctionIds([e])[0] === id);
    const ai = entry ? aiParts([entry]) : [];
    return { kind: wanted[i]?.kind as MaskKind, id, computed: entry !== undefined && components(entry).length > 0 && ai.every((p) => settled([p]) && !Number(p.fields["ErrorReason"] ?? 0)) };
  });
}

/** The photo rendered with only mask `id` darkened by 4 EV, then put back; `rest` is the same photo without the push. */
export async function xray(kit: Kit, uuid: string, id: string, rest: Buffer, name: string): Promise<{ shape: Uint8Array; jpeg: Buffer }> {
  const table = readTable(await kit.lab.settings(uuid));
  await kit.lab.apply(uuid, tableSettings(named(table, id, "AVG x-ray", storedSliders({ "local.exposure": -4 })), false));
  const jpeg = await kit.lab.render(uuid, name);
  await kit.lab.apply(uuid, tableSettings(table, false));
  return { shape: await footprint(rest, jpeg), jpeg };
}

const count = (m: Uint8Array): number => m.reduce((n, v) => n + v, 0);
/** Share of the picture, and where its middle lies from top (0) to bottom (1). */
export function describe(m: Uint8Array): { share: number; middle_from_top: number | null } {
  const n = count(m);
  const rows = m.reduce((sum, v, i) => sum + (v ? Math.floor(i / GRID) : 0), 0);
  return { share: Math.round((n / m.length) * 1000) / 1000, middle_from_top: n === 0 ? null : Math.round((rows / n / GRID) * 1000) / 1000 };
}
/** Shared part of two shapes over their union: 1 is the same shape. */
export function overlap(a: Uint8Array, b: Uint8Array): number {
  const both = a.reduce((n, v, i) => n + (v && b[i] ? 1 : 0), 0);
  const any = a.reduce((n, v, i) => n + (v || b[i] ? 1 : 0), 0);
  return any === 0 ? 1 : Math.round((both / any) * 1000) / 1000;
}

/** The keys whose values differ between two settings tables, with both values cut short. */
export function moved(a: Json, b: Json): Record<string, [unknown, unknown]> {
  const short = (v: unknown): unknown => (typeof v === "object" && v !== null ? JSON.stringify(v).slice(0, 120) : (v ?? null));
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
  return Object.fromEntries(keys.map((k) => [k, [short(a[k]), short(b[k])]]));
}
