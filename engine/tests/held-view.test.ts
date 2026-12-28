// Issue #324: one hold_view and one release_view around a tool call that moves Lightroom's view (mcp\held-view.ts), and
// selection_restored with its note in the answer.

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { selectionWas, viewLines } from "../src/devtools/view-probe.js";
import { IntentLibrary } from "../src/intents/index.js";
import { FILTER_OFF, SELECTION_MOVED, SELECTION_UNKNOWN } from "../src/mcp/held-view.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { installDevelop } from "./helpers/develop-sim.js";
import type { FakeReply } from "./helpers/fake-plugin.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let tools: Tools;
let restored: boolean | undefined;
const uuids = ["P1", "P2", "P3"];
const names = () => plugin.received.map((r) => r.name).filter((n) => n !== "ping" && n !== "hello");
const ok = (payload: unknown): FakeReply => ({ ok: true, payload });

beforeEach(() => {
  installDevelop(plugin, lr);
  restored = true;
  plugin.handlers.set("hold_view", () => ok({ held: true }));
  plugin.handlers.set("release_view", () => ok(restored === undefined ? [] : { selection_restored: restored }));
  plugin.handlers.set("get_settings", (p) => ok({ uuid: p["photo_uuid"], settings: lr.settings }));
  plugin.handlers.set("apply_auto", (p) => ok({ uuid: p["photo_uuid"], status: "unchanged", read_back: lr.settings, ms: 1 }));
  plugin.handlers.set("apply_denoise", (p) => ok({ uuid: p["photo_uuid"], status: "unchanged", ms: 1 }));
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, ensureBridge: async () => {} });
  plugin.received.length = 0;
});

it("view:probe reads bridge.log and the selection", () => {
  const log = '13:19:57.938 WARN  stall-diag: stall 18177 ms after idle\r\n13:19:57.952 INFO  restore: the selection from before did not hold\r\n';
  expect(viewLines(log)).toEqual({ did_not_hold: ["13:19:57.952 INFO  restore: the selection from before did not hold"], stalls_ms: [18177] });
  expect(selectionWas({ count: 1, photos: [{ uuid: "A" }] }, "A")).toBe(true);
  expect(selectionWas({ count: 2, photos: [{ uuid: "A" }, { uuid: "B" }] }, "A")).toBe(false);
});

describe("the view held around a call", () => {
  it("three photos: held once before the first, put back once after the last", async () => {
    const { json } = await tools.applyAuto({ uuids, tone: true });
    expect(json).toMatchObject({ counts: { unchanged: 3 }, selection_restored: true });
    expect(json).not.toHaveProperty("selection_note");
    const sent = names();
    expect([sent[0], sent.at(-1)]).toEqual(["hold_view", "release_view"]);
    expect(sent.filter((n) => n.endsWith("_view"))).toHaveLength(2);
    const ids = plugin.received.filter((r) => r.name.endsWith("_view")).map((r) => r.payload["hold_id"]);
    expect(ids[0]).toBe(ids[1]);
  });

  it("says whether the user's Library filter is on again (issue #467)", async () => {
    plugin.handlers.set("release_view", () => ok({ selection_restored: true, filter_restored: true }));
    const { json } = await tools.applyAuto({ uuids, tone: true });
    expect(json).toMatchObject({ selection_restored: true, filter_restored: true });
    expect(json).not.toHaveProperty("filter_note");
    plugin.handlers.set("release_view", () => ok({ selection_restored: true, filter_restored: false }));
    expect((await tools.applyAuto({ uuids, tone: true })).json).toMatchObject({ filter_restored: false, filter_note: FILTER_OFF });
  });

  it("time up: put back before not_yet is answered", async () => {
    let t = 0;
    const { json } = await tools.applyAuto({ uuids, tone: true }, { now: () => (t += 20), ms: 30 });
    expect(json["not_yet"]).toBeDefined();
    expect(json["selection_restored"]).toBe(true);
    expect(names().at(-1)).toBe("release_view");
  });

  it("a selection that did not hold is said, by the Develop tools and Denoise", async () => {
    restored = false;
    const told = { selection_restored: false, selection_note: SELECTION_MOVED };
    expect((await tools.applyAuto({ uuids: ["P1"], tone: true })).json).toMatchObject(told);
    expect((await tools.applyDenoise({ uuids: ["P1"], amount: 40 })).json).toMatchObject(told);
  });

  it("nothing moved: no field; no answer to the put-back: null", async () => {
    restored = undefined;
    expect((await tools.applyAuto({ uuids: ["P1"], tone: true })).json).not.toHaveProperty("selection_restored");
    plugin.handlers.set("release_view", () => ({ ok: false, error: { code: "busy", message: "busy", recoverable: true } }));
    expect((await tools.applyAuto({ uuids: ["P1"], tone: true })).json).toMatchObject({ selection_restored: null, selection_note: SELECTION_UNKNOWN });
  });

  it("a call that fails still puts the view back, and its error says when that failed", async () => {
    restored = false;
    plugin.handlers.set("apply_snapshot", () => ({ ok: false, error: { code: "not_applied", message: "not applied", recoverable: true } }));
    plugin.handlers.set("list_snapshots", () => ok({ uuid: lr.uuid, snapshots: [{ id: "S1", name: "AVG x" }] }));
    const err = await tools.applySnapshot({ uuid: lr.uuid, snapshot_id: "S1", confirm: true }).then(() => null, (e: unknown) => toToolError(e));
    expect(err?.message).toContain(SELECTION_MOVED);
    expect(err?.details).toMatchObject({ selection_restored: false });
    expect(names().at(-1)).toBe("release_view");
    plugin.handlers.set("release_view", () => ({ ok: false, error: { code: "busy", message: "busy", recoverable: true } }));
    const unknown = await tools.applySnapshot({ uuid: lr.uuid, snapshot_id: "S1", confirm: true }).then(() => null, (e: unknown) => toToolError(e));
    expect(unknown).toMatchObject({ code: err?.code, message: expect.stringContaining(SELECTION_UNKNOWN), details: { selection_restored: null } });
  });

  it("a plugin without hold_view works as before", async () => {
    plugin.handlers.delete("hold_view");
    const { json } = await tools.applyAuto({ uuids: ["P1"], tone: true });
    expect(json["photos"]).toHaveLength(1);
    expect(json).not.toHaveProperty("selection_restored");
    expect(names()).not.toContain("release_view");
  });
});
