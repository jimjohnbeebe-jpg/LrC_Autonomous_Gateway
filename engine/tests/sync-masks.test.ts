// lr_sync_series `masks` (issues #274, #347; src/sync/masks.ts, src/params/mask-carry.ts) against the simulated Lightroom,
// with Jim's captured table (linear, radial, sky, subject, luminance) as the source photo's masks.

import { describe, expect, it } from "vitest";
import { carriedMasks, maskAnswers, readTable, type Correction } from "../src/params/index.js";
import { C, IMAGE, M, MASK_TABLE_KEY, RECOMPUTED, WHAT } from "../src/params/mask-table.js";
import type { SyncSeriesArgs } from "../src/mcp/tools-propagation.js";
import { captureTable } from "./helpers/lightroom-sim-masks.js";
import { acceptedSession, addCopy, clean, lr, sent, sync, syncFails, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

type Json = Record<string, unknown>;
const NAMES = captureTable.map((e) => e[C.name]);
const table = (uuid: string): Correction[] => readTable((lr.copies.get(uuid) as { settings: Json }).settings);
const targets = (out: { json: Json }) => out.json["targets"] as Json[];
const partsOf = (e: Json): Json[] => e[C.masks] as Json[];

/** An accepted session on the master holding `masks`; its copies start with none. */
async function source(masks: readonly Json[] = captureTable): Promise<string> {
  clean();
  lr.settings[MASK_TABLE_KEY] = structuredClone(masks);
  return (await acceptedSession([{ contrast: 20 }])).id;
}
const bare = (n: number): string => addCopy(n, { [MASK_TABLE_KEY]: [], Contrast2012: 0 });
const args = (id: string, uuids: string[], extra: Partial<SyncSeriesArgs> = {}): SyncSeriesArgs => ({ source: { session_id: id }, targets: { uuids }, adaptive_exposure: false, return_image: "none", masks: "copy", ...extra });

describe("lr_sync_series: masks", () => {
  it("writes the settings and the masks as one History step, computed for each target", async () => {
    const id = await source();
    const [a, b] = [bare(1), bare(2)];
    lr.writes.length = 0;
    const out = await sync(args(id, [a, b]));
    const short = String(out.json["sync_id"]).slice(0, 4);
    expect(lr.writes).toEqual([{ uuid: a, name: `AVG sync ${short}` }, { uuid: b, name: `AVG sync ${short}` }]);
    expect(out.json).toMatchObject({ applied: 2, skipped: [], masks: { mode: "copy", copied: NAMES, left_out: [] } });
    expect(targets(out)[0]).toMatchObject({ changed: expect.arrayContaining(["contrast"]), masks: { copied: NAMES, not_made: [] } });
    expect(maskAnswers(table(a)).every((m) => m.state === "made")).toBe(true);
    const sky = (t: readonly Json[]): Json => t.flatMap(partsOf).find((m) => m[M.what] === WHAT.image) as Json;
    expect(sky(table(a))[IMAGE.digest]).not.toBe(sky(captureTable)[IMAGE.digest]);
  });

  it("sends none of what Lightroom computed for the source photo, and fresh ids", async () => {
    const id = await source();
    await sync(args(id, [bare(1)]));
    const written = (sent("apply_settings_ai").at(-1)?.["settings"] as Json)[MASK_TABLE_KEY] as Json[];
    expect(written.flatMap(partsOf).flatMap(Object.keys).filter((k) => RECOMPUTED.includes(k))).toEqual([]);
    const ids = (t: readonly Json[]): unknown[] => t.flatMap((e) => [e[C.id], ...partsOf(e).map((m) => m[M.id])]);
    expect(ids(written).filter((x) => ids(captureTable).includes(x))).toEqual([]);
  });

  it("copies only the masks with an empty parameter_mask", async () => {
    const id = await source();
    const a = bare(1);
    const out = await sync(args(id, [a], { parameter_mask: [] }));
    expect(targets(out)[0]).toMatchObject({ changed: [], masks: { copied: NAMES } });
    expect((lr.copies.get(a) as { settings: Json }).settings["Contrast2012"]).toBe(0);
  });

  it('skips a photo that has masks and writes nothing to it, unless told to "replace"', async () => {
    const id = await source();
    const a = addCopy(1, { [MASK_TABLE_KEY]: [structuredClone(captureTable[0])] });
    const b = bare(2);
    const out = await sync(args(id, [a, b]));
    expect(out.json["skipped"]).toMatchObject([{ uuid: a, code: "HAS_MASKS" }]);
    expect(sent("create_snapshot").filter((p) => p["photo_uuid"] === a)).toEqual([]);
    expect(table(a)).toHaveLength(1);
    expect(targets(out).map((t) => t["uuid"])).toEqual([b]);
    await sync(args(id, [a], { masks: "replace" }));
    expect(table(a).map((e) => e[C.name])).toEqual(NAMES);
  });

  it("takes out and names a mask Lightroom could not make, and keeps the others", async () => {
    const id = await source();
    lr.masks.tableRoute = "absent";
    const a = bare(1);
    const out = await sync(args(id, [a]));
    const made = captureTable.filter((e) => partsOf(e).every((m) => m[M.what] !== WHAT.image)).map((e) => e[C.name]);
    expect(targets(out)[0]).toMatchObject({ masks: { copied: made, not_made: [{ reason: expect.stringMatching(/found nothing/) }, {}] }, history_names: [expect.any(String), expect.stringMatching(/ masks$/)] });
    expect(table(a).map((e) => e[C.name])).toEqual(made);
  });

  it("writes gradients alone without the AI call, so a Lightroom before 16 takes them", async () => {
    const id = await source(captureTable.slice(0, 2));
    lr.masks.aiWrite = "unavailable";
    const a = bare(1);
    await sync(args(id, [a]));
    expect(sent("apply_settings_ai")).toEqual([]);
    expect(table(a)).toHaveLength(2);
  });

  it("refuses before anything is written: no masks, bare settings, an older plugin or Lightroom", async () => {
    const id = await source([]);
    const a = bare(1);
    expect((await syncFails(args(id, [a]))).code).toBe("NO_MASKS_TO_COPY");
    expect((await syncFails({ ...args(id, [a]), source: { settings: { contrast: 5 } } })).code).toBe("INVALID_ARGUMENTS");
    lr.settings[MASK_TABLE_KEY] = structuredClone(captureTable);
    lr.masks.aiWrite = "unknown";
    expect((await syncFails(args(id, [a]))).code).toBe("PLUGIN_TOO_OLD");
    lr.masks.aiWrite = "unavailable";
    expect((await syncFails(args(id, [a]))).code).toBe("FEATURE_UNAVAILABLE");
    expect(sent("create_snapshot").filter((p) => p["photo_uuid"] === a)).toEqual([]);
  });
});

describe("carriedMasks", () => {
  const image = (fields: Json): Correction => {
    const e = structuredClone(captureTable[2]) as Correction;
    Object.assign(partsOf(e)[0] as Json, fields);
    return e;
  };
  it("leaves behind what belongs to one photo, with the reason, and leaves the source table alone", () => {
    const person = image({ [IMAGE.subType]: 0, [IMAGE.subCategory]: 20036 });
    const nothing = image({ [IMAGE.errorReason]: 1 });
    const brush = structuredClone(captureTable[0]) as Correction;
    (partsOf(brush)[0] as Json)[M.what] = WHAT.aggregate;
    const rewritten = image({ [IMAGE.subType]: 3, [IMAGE.subCategory]: 13 }); // one person, as Lightroom stored it (Greptile, PR #392)
    const list = [person, rewritten, nothing, brush];
    const before = JSON.stringify(list);
    const got = carriedMasks(list);
    expect(got.entries).toEqual([]);
    expect(got.ai).toBe(false);
    expect(got.left.map((l) => l.reason)).toEqual([expect.stringMatching(/person/), expect.stringMatching(/person/), expect.stringMatching(/found nothing/), expect.stringMatching(/brush/)]);
    expect(JSON.stringify(list)).toBe(before);
  });
});
