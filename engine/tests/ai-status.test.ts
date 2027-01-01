// Issue #350: what Lightroom says of AI edits and locks (mcp\ai-status.ts; `locked` in the batch tools' answers),
// against the simulated Lightroom.

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BridgeError, type BridgeClient } from "../src/bridge/index.js";
import { runCheck } from "../src/devtools/aistatus-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { judgeByStatus, pairEdits, plainName, type AiStatus } from "../src/mcp/ai-status.js";
import { applyDenoise } from "../src/mcp/tools-denoise.js";
import { updateAiSettings } from "../src/mcp/tools-develop.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { installDevelop } from "./helpers/develop-sim.js";
import { installPresets, newTools } from "./helpers/presets-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const seen = (needs_update: boolean, edits?: AiStatus["edits"]): AiStatus => ({ uuid: "A", found: true, needs_update, ...(edits ? { edits } : {}) });
const LOCKED = () => ({ ok: false as const, error: { code: "photo_locked", message: "Lightroom is running a background operation on this photo", recoverable: true } });

describe("aistatus:check's steps", () => {
  const run = async (status: string, row: Partial<AiStatus>, lock: boolean) => {
    const fake = {
      request: async (name: string) => (name === "ai_status" ? { supported: { lock, needs_update: true, details: true }, photos: [{ uuid: "A", found: true, ...row }], ms: 1 } : name === "probe_write_gate" ? { status: "executed" } : {}),
    } as unknown as BridgeClient;
    const photo = { uuid: "A", filename: "a.nef" };
    const tool = async (name: string) => ({ photos: [{ status: name === "lr_create_mask_batch" && status === "ok" ? "created" : name === "lr_apply_denoise" && status === "ok" ? "applied" : status === "ok" ? "sent" : status }] });
    return (await runCheck({ client: fake, masked: photo, denoised: photo, tool, say: () => {}, after: 0, pollMs: 1 })).map((s) => s.ok);
  };

  it("fails each step that observed nothing, and passes one that did", async () => {
    expect(await run("ok", {}, true)).toEqual(Array(7).fill(true));
    expect(await run("failed", {}, true)).toEqual([true, false, false, true, false, false, true]);
    expect(await run("ok", { found: false }, true)).toEqual(Array(7).fill(false));
    expect(await run("ok", { error: "isAvailableForEditing: boom" }, true)).toEqual(Array(7).fill(false));
    expect(await run("ok", {}, false)).toEqual(Array(7).fill(false));
  });
});

describe("judgeByStatus", () => {
  const stale = [{ name: "Entrauschen", ok: false }];
  const fresh = [{ name: "Entrauschen", ok: true }];

  it("says updated, unchanged or sent from Lightroom's lists, and nothing when they do not say", () => {
    expect(judgeByStatus(seen(true, stale), seen(false, fresh))?.status).toBe("updated");
    expect(judgeByStatus(seen(false, fresh), seen(false, fresh))?.status).toBe("unchanged");
    expect(judgeByStatus(seen(false, []), seen(false, []))?.status).toBe("unchanged");
    expect(judgeByStatus(seen(true, stale), seen(true, stale))).toMatchObject({ status: "sent", reason: expect.stringContaining("Entrauschen") });
    expect(judgeByStatus(seen(true), seen(false))).toBeNull(); // before 16.0
    expect(judgeByStatus(seen(true, []), seen(true, []))).toBeNull(); // cached status only
    expect(judgeByStatus(null, seen(false, fresh))).toBeNull();
  });

  it("reads the words out of Lightroom's text key", () => {
    expect(["$$$/CRaw/Filter/Title/Masking=Masking", "Entrauschen", "$$$/no words="].map(plainName)).toEqual(["Masking", "Entrauschen", "$$$/no words="]);
  });

  it("pairs each edit before and after, keeping one listed on one side only", () => {
    expect(pairEdits([{ name: "a", ok: false }, { name: "gone", ok: true }], [{ name: "a", ok: true }, { name: "new", ok: true }])).toEqual([
      { name: "a", ok_before: false, ok_after: true },
      { name: "new", ok_after: true },
      { name: "gone", ok_before: true },
    ]);
  });
});

describe("lr_update_ai_settings with ai_status", () => {
  let tools: Tools;
  beforeEach(() => {
    installDevelop(plugin, lr);
    tools = new Tools({
      client,
      map,
      previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
      intents: new IntentLibrary({ map, userDir }),
      sessionLogDir: logDir,
      engineVersion: "test",
      ensureBridge: () => client.waitConnected(2000).then(() => undefined),
    });
  });
  const run = async () => (await tools.call(updateAiSettings, { uuids: [lr.uuid] })).json;
  const photo = (j: Record<string, unknown>) => (j["photos"] as Array<Record<string, unknown>>)[0]!;

  it("names each AI edit before and after, and judges a photo without masks from them", async () => {
    let ok = false;
    plugin.handlers.set("ai_status", () => {
      const payload = { supported: { lock: true, needs_update: true, details: true }, photos: [{ uuid: lr.uuid, found: true, needs_update: !ok, edits: [{ name: "Denoise", ok }] }], ms: 1 };
      ok = true;
      return { ok: true, payload };
    });
    expect(photo(await run())).toMatchObject({ status: "updated", ai_edits: [{ name: "Denoise", ok_before: false, ok_after: true }] });
  });

  it("answers as before with a plugin that has no ai_status", async () => {
    plugin.handlers.set("ai_status", () => ({ ok: false, error: { code: "unknown_command", message: "?", recoverable: false } }));
    const p = photo(await run());
    expect(p["status"]).toBe("sent");
    expect(p).not.toHaveProperty("ai_edits");
  });

  it("lists a locked photo apart, not started", async () => {
    plugin.handlers.set("create_snapshot", LOCKED);
    const out = await run();
    expect(out).toMatchObject({ photos: [], failed: [], locked: [lr.uuid], counts: { locked: 1 } });
    expect(plugin.received.map((r) => r.name)).not.toContain("update_ai_settings");
  });
});

describe("locked photos in the other batches", () => {
  beforeEach(() => void installPresets());

  it("lr_apply_preset and lr_sync_series return them in `locked`", async () => {
    plugin.handlers.set("create_snapshot", LOCKED);
    const tools = newTools();
    expect((await tools.applyPreset({ preset_uuid: "U-WARM", uuids: ["SIM-UUID"] })).json).toMatchObject({ applied: [], failed: [], locked: ["SIM-UUID"] });
    const sync = (await tools.syncSeries({ source: { settings: { exposure: 0.2 } }, targets: { uuids: ["SIM-UUID"] }, adaptive_exposure: false, return_image: "none", long_edge: 1024 })).json;
    expect(sync).toMatchObject({ applied: 0, skipped: [], locked: ["SIM-UUID"] });
    expect(plugin.received.map((r) => r.name)).not.toContain("apply_settings");
  });

  it("lr_apply_denoise returns them in `locked`", async () => {
    plugin.handlers.set("apply_denoise", LOCKED);
    const out = (await newTools().call(applyDenoise, { uuids: ["SIM-UUID"], amount: 30 })).json;
    expect(out).toMatchObject({ photos: [], failed: [], locked: ["SIM-UUID"], counts: { failed: 0, locked: 1 } });
  });

  it("passes the plugin's code and message on, as for ai_compute_pending", () => {
    const e = toToolError(new BridgeError("photo_locked", LOCKED().error.message, true, "apply_settings"));
    expect([e.code, e.recoverable, e.message]).toEqual(["PHOTO_LOCKED", true, LOCKED().error.message]);
  });
});
