// GitHub issue #356: lr_set_reflection_removal (tools-develop-panels.ts), against the simulated Lightroom with a stand-in
// for the plugin's command. The plugin's own part, that the panel is read first, is in plugin\spec\Reflection_spec.lua.

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { PANEL_DEFS } from "../src/mcp/defs-develop-panels.js";
import { Tools } from "../src/mcp/index.js";
import { setReflectionRemoval, type SetReflectionRemovalArgs } from "../src/mcp/tools-develop-panels.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const OFF = { on: false, amount: 100, quality: "preview", enabled: true, supported: true };
let tools: Tools;
beforeEach(() => {
  tools = new Tools({
    client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
});

const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
const set = async (a: Omit<SetReflectionRemovalArgs, "uuids">) => (await tools.call(setReflectionRemoval, { uuids: [lr.uuid], ...a })).json;
const photo = (json: Record<string, unknown>) => (json["photos"] as Array<Record<string, unknown>>)[0]!;
/** The plugin's answer: a snapshot, the made-up key `Stored` changed when `stored`, and the panel around it. */
function answers(after: object | undefined, { status = "applied", stored = true, reason = undefined as string | undefined } = {}): void {
  plugin.handlers.set("set_reflection_removal", async (p, id) => {
    const snap = (await plugin.handlers.get("create_snapshot")!({ photo_uuid: p["photo_uuid"], name: p["snapshot_name"] }, id)) as unknown as { payload: { snapshot_id: string } };
    if (stored) lr.settings["Stored"] = { v: 1 };
    return { ok: true, payload: { uuid: p["photo_uuid"], status, ...(reason ? { reason } : {}), snapshot: { id: snap.payload.snapshot_id, name: p["snapshot_name"] }, read_back: structuredClone(lr.settings), ms: 5, before: OFF, ...(after ? { after } : {}) } };
  });
}

describe("lr_set_reflection_removal", () => {
  it("sends the state asked for and gives the panel before and after", async () => {
    const after = { ...OFF, on: true, amount: 60, quality: "standard" };
    answers(after);
    const p = photo(await set({ active: true, amount: 60, quality: "standard" }));
    expect(p).toMatchObject({ status: "applied", snapshot: { name: expect.stringMatching(/^AVG pre-reflection /) }, reflection_removal: { before: OFF, after }, changed: { reflection_removal: { before: OFF, after } } });
    expect(sent("set_reflection_removal")).toEqual([{ photo_uuid: lr.uuid, snapshot_name: expect.any(String), active: true, amount: 60, quality: "standard" }]);
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it.each([
    ["the amount is another", { ...OFF, on: true, amount: 100 }, {}, /did not store amount; the photo was put back/],
    ["it stayed off", OFF, {}, /did not store Reflection Removal on/],
    ["the panel was not read", undefined, {}, /did not store Reflection Removal on/],
    ["the settings did not change", { ...OFF, on: true, amount: 60 }, { status: "unchanged", stored: false }, /did not store the change the Develop panel showed/],
  ])("puts the photo back when %s", async (_what, after, how, reason) => {
    answers(after, how);
    const p = photo(await set({ active: true, amount: 60 }));
    expect(p).toMatchObject({ status: "not_taken", put_back: true, reason: expect.stringMatching(reason), reflection_removal: { before: OFF, after: OFF } });
    expect(lr.settings).not.toHaveProperty("Stored");
  });

  it("does not say put back when Lightroom stored the change only after it was read", async () => {
    answers({ ...OFF, on: true, amount: 60 }, { status: "unchanged", stored: false });
    const restore = plugin.handlers.get("apply_snapshot")!;
    plugin.handlers.set("apply_snapshot", async (p, id) => {
      await restore(p, id);
      return { ok: true, payload: { uuid: p["photo_uuid"], read_back: { ...lr.settings, Stored: { v: 1 } } } };
    });
    expect(photo(await set({ active: true, amount: 60 }))).toMatchObject({ status: "not_taken", put_back: false, reflection_removal: { before: OFF, after: null } });
  });

  it("puts the photo back after a failure part of the way", async () => {
    answers({ ...OFF, on: true, amount: 100 }, { status: "failed", reason: "the panel did not show the change" });
    expect(photo(await set({ active: true, amount: 60 }))).toMatchObject({ status: "failed", put_back: true, reason: expect.stringContaining("the panel did not show the change; the photo was put back") });
  });

  it("passes on a photo already so and one Lightroom does not support it for, with nothing to put back", async () => {
    const plain = (status: string, state: object, reason?: string) =>
      plugin.handlers.set("set_reflection_removal", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], status, ...(reason ? { reason } : {}), read_back: lr.settings, ms: 5, before: state, ...(reason ? {} : { after: state }) } }));
    plain("unchanged", OFF);
    expect(photo(await set({ active: false }))).toMatchObject({ status: "unchanged", reflection_removal: { before: OFF, after: OFF } });
    plain("skipped", { ...OFF, supported: false }, "Lightroom says Reflection Removal is not supported for this photo; nothing was changed");
    expect(photo(await set({ active: true }))).toMatchObject({ status: "skipped", reason: expect.stringContaining("not supported"), changed: {}, reflection_removal: { after: { ...OFF, supported: false } } });
    // A new photo's white balance is filled in when Develop opens it: no change of the tool's.
    plugin.handlers.set("set_reflection_removal", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], status: "skipped", reason: "?", read_back: { ...lr.settings, Exposure2012: 1.5 }, ms: 5, before: OFF } }));
    expect(photo(await set({ active: true }))["changed"]).toEqual({});
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("checks the arguments, and an older plugin gives FEATURE_UNAVAILABLE", async () => {
    const s = PANEL_DEFS.find((d) => d.name === "lr_set_reflection_removal")!.schema;
    for (const good of [{ active: false }, { active: true }, { active: true, amount: -100, quality: "best" }]) expect(s.safeParse({ uuids: ["A"], ...good }).success).toBe(true);
    for (const bad of [{}, { amount: 50 }, { active: false, amount: 50 }, { active: false, quality: "best" }, { active: true, amount: 101 }, { active: true, amount: 1.5 }, { active: true, quality: "high" }]) expect(s.safeParse({ uuids: ["A"], ...bad }).success).toBe(false);
    plugin.handlers.set("set_reflection_removal", () => ({ ok: false, error: { code: "unknown_command", message: "?", recoverable: false } }));
    expect((await set({ active: true }))["failed"]).toMatchObject([{ code: "FEATURE_UNAVAILABLE" }]);
  });
});
