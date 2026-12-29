// GitHub issue #422: lr_set_enhance and lr_check_print_size (tools-enhance.ts) against the simulated Lightroom with a
// stand-in for the plugin's command, whose own part is in plugin\spec\Enhance_spec.lua; and the print arithmetic.

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { doubled, printCheck } from "../src/mcp/print-size.js";
import { checkPrintSize, setEnhance, type CheckPrintSizeArgs, type SetEnhanceArgs } from "../src/mcp/tools-enhance.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const OFF = { raw_details: false, super_resolution: false, denoise: false };
const FULL = { width: 8256, height: 5504 };
let tools: Tools;
let cropped: typeof FULL | null = FULL;
beforeEach(() => {
  cropped = FULL;
  tools = new Tools({
    client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
  const context = plugin.handlers.get("get_context")!;
  plugin.handlers.set("get_context", async (p, id) => {
    const r = await context(p, id);
    return r !== "silent" && r.ok ? { ok: true, payload: { ...(r.payload as object), ...FULL, cropped_dimensions: cropped } } : r;
  });
});

const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
const set = async (a: Omit<SetEnhanceArgs, "uuids">) => ((await tools.call(setEnhance, { uuids: [lr.uuid], ...a })).json["photos"] as Array<Record<string, unknown>>)[0]!;
const print = async (a: Omit<CheckPrintSizeArgs, "uuid">) => (await tools.call(checkPrintSize, { uuid: lr.uuid, ...a })).json;

/** The plugin's command: a snapshot, and the photo's size doubled when Super Resolution goes on. */
function answers(after: object | undefined, status = "applied"): void {
  plugin.handlers.set("set_enhance", async (p, id) => {
    const snap = (await plugin.handlers.get("create_snapshot")!({ photo_uuid: p["photo_uuid"], name: p["snapshot_name"] }, id)) as unknown as { payload: { snapshot_id: string } };
    lr.settings["Stored"] = { v: 1 };
    if (p["option"] === "super_resolution") cropped = { width: FULL.width * 2, height: FULL.height * 2 };
    return { ok: true, payload: { uuid: p["photo_uuid"], status, snapshot: { id: snap.payload.snapshot_id, name: p["snapshot_name"] }, read_back: structuredClone(lr.settings), ms: 5, before: OFF, ...(after ? { after } : {}) } };
  });
}

describe("lr_set_enhance", () => {
  it("sends the option and gives what is on, and the pixels, before and after", async () => {
    const after = { ...OFF, super_resolution: true };
    answers(after);
    expect(await set({ option: "super_resolution", active: true })).toMatchObject({ status: "applied", snapshot: { name: expect.stringMatching(/^AVG pre-enhance /) }, enhance: { before: OFF, after }, pixels: { before: FULL, after: { width: 16512, height: 11008 } } });
    expect(sent("set_enhance")).toEqual([{ photo_uuid: lr.uuid, snapshot_name: expect.any(String), option: "super_resolution", active: true }]);
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it.each([["the panel does not show it", OFF], ["the panel was not read", undefined]])("puts the photo back when %s", async (_what, after) => {
    answers(after);
    expect(await set({ option: "raw_details", active: true })).toMatchObject({ status: "not_taken", put_back: true, reason: expect.stringMatching(/did not store Raw Details on; the photo was put back/), enhance: { after: OFF } });
    expect(lr.settings).not.toHaveProperty("Stored");
  });

  it("passes on the conflict with Denoise, with nothing written or put back", async () => {
    const before = { ...OFF, denoise: true };
    plugin.handlers.set("set_enhance", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], status: "skipped", reason: "Denoise is on", conflict: "denoise", read_back: lr.settings, ms: 5, before, after: before } }));
    const photo = await set({ option: "super_resolution", active: true });
    expect(photo).toMatchObject({ status: "skipped", conflict: "denoise", changed: {}, enhance: { before, after: before } });
    expect(photo).not.toHaveProperty("pixels");
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("gives FEATURE_UNAVAILABLE for a plugin without the command", async () => {
    plugin.handlers.set("set_enhance", () => ({ ok: false, error: { code: "unknown_command", message: "?", recoverable: false } }));
    expect((await tools.call(setEnhance, { uuids: [lr.uuid], option: "raw_details", active: true })).json["failed"]).toMatchObject([{ code: "FEATURE_UNAVAILABLE" }]);
  });
});

describe("lr_check_print_size", () => {
  it("says a 24 x 36 print of 45 megapixels needs no Super Resolution, and changes nothing", async () => {
    const r = await print({ width: 24, height: 36 });
    expect(r).toMatchObject({ verdict: "enough", ppi: 229, needed_ppi: 150, cut_pct: 0, super_resolution_on: false, pixels: FULL, advice: expect.stringMatching(/^At 36 x 24 in .*Super Resolution is not needed\.$/) });
    expect(plugin.received.map((x) => x.name).filter((n) => !["hello", "ping"].includes(n))).toEqual(["get_context", "get_settings"]);
  });

  it("advises Super Resolution where it is enough, with the choice against Denoise, and says when even that is too little", async () => {
    cropped = { width: 3000, height: 2000 };
    Object.assign(lr.settings, { CropRight: 3000 / 8256, CropBottom: 2000 / 5504 });
    expect(await print({ width: 36, height: 24 })).toMatchObject({ verdict: "super_resolution", ppi: 83, cropped: true, advice: expect.stringMatching(/lr_set_enhance option super_resolution.*does not allow Super Resolution and Denoise together/) });
    expect(await print({ width: 72, height: 48 })).toMatchObject({ verdict: "too_few", largest_print: { now: "20 x 13.3 in", with_super_resolution: "40 x 26.7 in" } });
    expect(await print({ width: 72, height: 48, viewing_distance: 160 })).toMatchObject({ verdict: "super_resolution", needed_ppi: 72 });
  });

  it("sees that Super Resolution is on, from the sizes, on a cropped photo too", async () => {
    cropped = { width: 6000, height: 4000 };
    Object.assign(lr.settings, { CropRight: 3000 / 8256, CropBottom: 2000 / 5504 });
    const r = await print({ width: 36, height: 24 });
    expect(r).toMatchObject({ verdict: "enough", ppi: 167, super_resolution_on: true, advice: expect.stringContaining("would not do without it") });
    expect(r["largest_print"]).not.toHaveProperty("with_super_resolution");
    expect(await print({ width: 60, height: 40 })).toMatchObject({ verdict: "too_few", ppi: 100, advice: expect.stringMatching(/cannot be applied twice/) });
    expect((await print({ width: 10, height: 15, unit: "cm" }))["advice"]).toMatch(/^At 15 x 10 cm .*leaves Denoise free/);
  });
});

it("says nothing about a print when only the uncropped size is known (Greptile, PR #452)", async () => {
  cropped = null;
  await expect(print({ width: 36, height: 24 })).rejects.toMatchObject({ code: "NO_PHOTO_SIZE" });
});

describe("printCheck", () => {
  it("turns the paper to the photo, fills it, and says what is cut off", () => {
    expect(printCheck({ width: 4000, height: 6000 }, { width: 10, height: 8 })).toMatchObject({ print: { width: 8, height: 10 }, ppi: 500, cut_pct: 16.7, needed_ppi: 268 });
    expect(printCheck(FULL, { width: 6, height: 4 }).needed_ppi).toBe(300);
  });
  it("tells doubled pixels from a crop", () => {
    expect(doubled({ width: 7018, height: 4678 }, FULL, 0.7225)).toBe(false);
    expect(doubled({ width: 14035, height: 9357 }, FULL, 0.7225)).toBe(true); // the sizes of AI-PANELS-356.md run 1
  });
});
