// Issue #309: lr_create_mask_batch (tools-mask-batch.ts) and lr_summarize_develop_settings (tools-develop-summary.ts)
// against the simulated Lightroom, whose AI masks compute, find nothing, fail or never finish (lightroom-sim-masks.ts).

import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/index.js";
import { IntentLibrary } from "../src/intents/index.js";
import { DEVELOP_BATCH_DEFS } from "../src/mcp/defs-develop-batch.js";
import { Tools, toToolError, type ToolError } from "../src/mcp/index.js";
import { summarizeDevelop, type SummarizeArgs } from "../src/mcp/tools-develop-summary.js";
import { createMaskBatch, type MaskBatchArgs } from "../src/mcp/tools-mask-batch.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { MASK_TABLE_KEY, type Correction } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { captureTable } from "./helpers/lightroom-sim-masks.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
const OTHER = captureTable[1] as Correction;
const B = "SIM-LIB-2";
const FAST = { computeMs: 300, pollMs: 5, pollMaxMs: 10, dialogAfterMs: 20, probeEveryMs: 10, settleMs: 30 };

let tools: Tools;
beforeEach(() => {
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
  lr.settings[MASK_TABLE_KEY] = [structuredClone(OTHER)];
  const second = lr.library.find(B);
  if (!second) throw new Error("the sim has no second photo");
  second.settings = { ...structuredClone(lr.settings), [MASK_TABLE_KEY]: [] };
});

const fails = async (p: Promise<ToolOutput>): Promise<ToolError> => {
  try {
    await p;
  } catch (err) {
    return toToolError(err);
  }
  throw new Error("expected the call to fail");
};
const batch = (args: Partial<MaskBatchArgs> = {}, ms = 0) =>
  tools.call((ctx, a: MaskBatchArgs) => createMaskBatch(ctx, a, { now: () => performance.now(), ms }, FAST), { uuids: [lr.uuid], kind: "sky", sliders: { "local.exposure": -0.5 }, ...args });
const masks = (uuid = lr.uuid): Correction[] => (lr.settingsOf(uuid)[MASK_TABLE_KEY] ?? []) as Correction[];
type Photo = { uuid: string; status: string; reason?: string; mask?: { id: string }; masks?: unknown; snapshot?: { id: string; name: string } };
const photos = (out: ToolOutput) => out.json["photos"] as Photo[];
const sent = () => plugin.received.map((r) => r.name);
const schema = (name: string) => DEVELOP_BATCH_DEFS.find((d) => d.name === name)?.schema;

describe("lr_create_mask_batch", () => {
  it("adds the computed mask to each photo, a snapshot first, and carries the other masks", async () => {
    const out = await batch({ uuids: [lr.uuid, B] }, 5000);
    expect(photos(out)).toMatchObject([
      { uuid: lr.uuid, status: "created", mask: { kind: "sky", sliders: { "local.exposure": -0.5 } }, masks: { before: 1, after: 2 } },
      { uuid: B, status: "created", masks: { before: 0, after: 1 } },
    ]);
    expect(masks()[0]).toEqual(OTHER);
    expect(masks()[1]?.["CorrectionID"]).toBe(photos(out)[0]?.mask?.id);
    const order = sent().filter((n) => ["create_snapshot", "apply_settings", "update_ai_settings"].includes(n));
    expect(order).toEqual(["create_snapshot", "apply_settings", "update_ai_settings", "create_snapshot", "apply_settings", "update_ai_settings"]);
    expect(out.json["counts"]).toEqual({ created: 2 });
    expect(lr.snapshots.get(String(photos(out)[0]?.snapshot?.id))?.[MASK_TABLE_KEY]).toEqual([OTHER]);
  });

  it("takes the mask out again where Lightroom finds nothing, and goes on", async () => {
    lr.masks.tableRoute = "absent";
    const out = await batch({ uuids: [lr.uuid, B] }, 5000);
    expect(photos(out).map((p) => p.status)).toEqual(["nothing_found", "nothing_found"]);
    expect(photos(out)[0]?.reason).toContain("taken out again");
    expect(masks()).toEqual([OTHER]);
    expect(masks(B)).toEqual([]);
  });

  it("takes it out when Lightroom reports the update failed or refuses it", async () => {
    for (const route of ["failed", "abandoned", "unavailable"] as const) {
      lr.masks.tableRoute = route;
      expect(photos(await batch())[0], route).toMatchObject({ status: "failed", reason: expect.stringContaining("taken out again") });
      expect(masks(), route).toEqual([OTHER]);
    }
  });

  it("reports a photo still computing as pending, writes nothing more to it and starts no other photo", async () => {
    lr.masks.gate = "slow";
    lr.masks.heldProbes = 100_000;
    const out = await batch({ uuids: [lr.uuid, B] }, 0);
    expect(photos(out)).toMatchObject([{ uuid: lr.uuid, status: "pending", mask: { kind: "sky" }, reason: expect.stringContaining("Do not run this photo again") }]);
    expect(out.json["not_yet"]).toEqual([B]);
    expect(sent().filter((n) => n === "apply_settings" || n === "apply_snapshot")).toHaveLength(1);
    expect(masks()).toHaveLength(2);
    expect(masks(B)).toEqual([]);
  });

  it("answers pending, not an error, when the connection drops after the mask was written", async () => {
    plugin.handlers.set("update_ai_settings", () => {
      plugin.dropEventClient();
      return "silent";
    });
    const out = await batch({ uuids: [lr.uuid, B] }, 5000);
    expect(photos(out)).toMatchObject([{ status: "pending", snapshot: { id: expect.any(String) } }]);
    expect(out.json["not_yet"]).toEqual([B]);
  });

  it("writes nothing more when the update is over with no result", async () => {
    lr.masks.tableRoute = "late";
    const out = await batch({ uuids: [lr.uuid, B] }, 5000);
    expect(photos(out)).toMatchObject([{ status: "failed", reason: expect.stringContaining("restart Lightroom") }]);
    expect(sent().filter((n) => n === "apply_settings")).toHaveLength(1);
    expect(out.json["not_yet"]).toEqual([B]);
  });

  it("puts the photo back when Lightroom does not take the table, with no AI update sent", async () => {
    lr.ignored.add(MASK_TABLE_KEY);
    expect(photos(await batch())[0]).toMatchObject({ status: "not_taken", reason: expect.stringContaining("put back") });
    expect(sent()).toContain("apply_snapshot");
    expect(sent()).not.toContain("update_ai_settings");
    expect(masks()).toEqual([OTHER]);
  });

  const refusal = { ok: false as const, error: { code: "busy", message: "the write gate is busy", recoverable: true } };

  it("says the mask may still be there when the put-back is refused or does not put it back", async () => {
    const real = plugin.handlers.get("apply_settings")!;
    plugin.handlers.set("apply_settings", async (p, id) => {
      const reply = await real(p, id);
      if (reply !== "silent" && reply.ok) (reply.payload as { read_back: Record<string, unknown> }).read_back[MASK_TABLE_KEY] = [OTHER];
      return reply;
    });
    for (const route of [() => refusal, () => ({ ok: true as const, payload: { read_back: {} } })]) {
      plugin.handlers.set("apply_snapshot", route);
      const out = await batch({ uuids: [lr.uuid, B] }, 5000);
      expect(photos(out)).toMatchObject([{ status: "failed", snapshot: { id: expect.any(String) }, mask: { id: expect.any(String) }, reason: expect.stringContaining("may still be on it") }]);
      expect(out.json["not_yet"]).toEqual([B]);
    }
  });

  it("reports failed, not nothing_found, when taking the mask out again is refused", async () => {
    lr.masks.tableRoute = "absent";
    const real = plugin.handlers.get("apply_settings")!;
    plugin.handlers.set("apply_settings", (p, id) => (p["put_back"] ? refusal : real(p, id)));
    const out = await batch({ uuids: [lr.uuid, B] }, 5000);
    expect(photos(out)).toMatchObject([{ status: "failed", mask: { id: expect.any(String) }, reason: expect.stringContaining("may still be on the photo") }]);
    expect(out.json["not_yet"]).toEqual([B]);
  });

  it("answers failed, not pending, when the update was never sent", async () => {
    const real = client.request.bind(client);
    const spy = vi.spyOn(client, "request").mockImplementation(((name: Parameters<typeof real>[0], ...rest: [never, never]) =>
      name === "update_ai_settings" ? Promise.reject(new BridgeError("not_connected", "bridge is closed", true, name)) : real(name, ...rest)) as typeof client.request);
    const out = await batch({ uuids: [lr.uuid, B] }, 5000);
    spy.mockRestore();
    expect(photos(out)).toMatchObject([{ status: "failed", snapshot: { id: expect.any(String) }, reason: expect.stringContaining("never asked to compute it") }]);
    expect(out.json["not_yet"]).toEqual([B]);
  });

  it("names the snapshot when the write gets no answer", async () => {
    const real = client.request.bind(client);
    const spy = vi.spyOn(client, "request").mockImplementation(((name: Parameters<typeof real>[0], ...rest: [never, never]) =>
      name === "apply_settings" ? Promise.reject(new BridgeError("timeout", "no answer in time", true, name)) : real(name, ...rest)) as typeof client.request);
    const error = await fails(batch({}, 5000));
    spy.mockRestore();
    expect(error.message).toMatch(/may still write .*snapshot "AVG pre-mask-batch/);
  });

  it("keeps a mask added after the photo was first read", async () => {
    const real = plugin.handlers.get("create_snapshot")!;
    plugin.handlers.set("create_snapshot", (p, id) => {
      lr.settings[MASK_TABLE_KEY] = [structuredClone(OTHER), structuredClone(captureTable[0] as Correction)];
      return real(p, id);
    });
    expect(photos(await batch({}, 5000))[0]?.status).toBe("created");
    expect(masks()).toHaveLength(3);
  });

  it("refuses an offline original before its snapshot, an unknown slider before anything, and kinds that need a point", async () => {
    lr.missing.add(lr.uuid);
    expect((await batch()).json["failed"]).toMatchObject([{ uuid: lr.uuid, code: "ORIGINAL_MISSING" }]);
    expect(sent()).not.toContain("create_snapshot");
    const before = sent().length;
    expect((await fails(batch({ sliders: { exposure: 1 } }))).code).toBe("UNKNOWN_PARAMETER");
    expect(sent()).toHaveLength(before);
    const s = schema("lr_create_mask_batch");
    const args = { uuids: ["A"], sliders: { "local.exposure": 1 } };
    expect(s?.safeParse({ ...args, kind: "sky" }).success).toBe(true);
    for (const kind of ["person_entire", "linear", "objects"]) expect(s?.safeParse({ ...args, kind }).success, kind).toBe(false);
  });
});

describe("lr_summarize_develop_settings", () => {
  const summarize = (args: SummarizeArgs, ms = 5000) => tools.call((ctx, a: SummarizeArgs) => summarizeDevelop(ctx, a, { now: () => performance.now(), ms }), args);

  it("summarizes the named photos by camera and ISO, writing nothing", async () => {
    lr.settings["Exposure2012"] = 1;
    Object.assign(lr.library.find(B)?.settings ?? {}, { Exposure2012: 0.5 });
    const out = await summarize({ uuids: [lr.uuid, B] });
    expect(out.json).toMatchObject({ matched: 2, read: 2, truncated: false, groups: [{ camera: "NIKON Z 8", pipeline: "raw", iso: "1-400", photos: 2, settings: { exposure: { median: 0.75, min: 0.5, max: 1, count: 2 } } }] });
    expect(out.json["note"]).toBeUndefined();
    expect(lr.writes).toEqual([]);
  });

  it("says plainly when not every photo was read: time, max_photos, a photo it cannot read", async () => {
    expect((await summarize({ uuids: [lr.uuid, B] }, -1)).json).toMatchObject({ matched: 2, read: 1, truncated: true, note: expect.stringContaining("1 of 2 photos") });
    expect((await summarize({ uuids: [lr.uuid, B], max_photos: 1 })).json).toMatchObject({ truncated: true, note: expect.stringContaining("max_photos") });
    expect((await summarize({ uuids: [lr.uuid, "GONE"] })).json).toMatchObject({ read: 1, truncated: true, failed: [{ uuid: "GONE" }] });
  });

  it("takes the photos rated at least min_rating, 4 by default, and refuses uuids with a rating", async () => {
    await summarize({ max_photos: 5 });
    expect(plugin.received.find((r) => r.name === "search_photos")?.payload).toEqual({ criteria: [{ criteria: "rating", operation: ">=", value: 4 }], offset: 0, limit: 5 });
    expect(schema("lr_summarize_develop_settings")?.safeParse({ uuids: ["A"], min_rating: 3 }).success).toBe(false);
    expect(schema("lr_summarize_develop_settings")?.safeParse({ rating: 4, min_rating: 3 }).success).toBe(false);
  });

  it("takes an exact rating in one call, and leaves out virtual copies when asked (issue #328)", async () => {
    await summarize({ rating: 4, max_photos: 5 });
    expect(plugin.received.find((r) => r.name === "search_photos")?.payload["criteria"]).toEqual([{ criteria: "rating", operation: "==", value: 4 }]);
    const real = plugin.handlers.get("get_context")!;
    plugin.handlers.set("get_context", async (p, id) => {
      const r = (await real(p, id)) as { ok: true; payload: Record<string, unknown> };
      return { ...r, payload: { ...r.payload, is_virtual_copy: p["photo_uuid"] === B } };
    });
    expect((await summarize({ uuids: [lr.uuid, B], virtual_copies: false })).json).toMatchObject({ matched: 2, read: 1, virtual_copies_left_out: 1, truncated: false });
    expect((await summarize({ uuids: [lr.uuid, B] })).json).toMatchObject({ read: 2 });
  });
});
