// The size and quality of a preview without a size (issue #406): the settings page's, or the open session's, so that the
// next step need not render again; and the checks of issues #406 and #382 on the simulated Lightroom.

import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { attempt, type Lightroom } from "../src/devtools/parity/kit.js";
import { sessionSized, statusFiles } from "../src/devtools/upkeep-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools, type BridgeGate } from "../src/mcp/index.js";
import { SHEET_CELL_LONG_EDGE, getContactSheet } from "../src/mcp/tools-sheet.js";
import { PreviewService } from "../src/preview/index.js";
import { PageSettings } from "../src/settings/index.js";
import { defaultSimPrefs } from "./helpers/lightroom-sim-prefs.js";
import { clean, client, lr, map, plugin, tmp, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

let settings: PageSettings;
let previews: PreviewService;
let bridge: boolean;
const make = (page: PageSettings | null): Tools =>
  new Tools({ client, map, previews, intents: new IntentLibrary({ map }), sessionLogDir: path.join(tmp, "logs"), ...(page ? { settings: page } : {}), engineVersion: "test", ensureBridge: () => (bridge ? client.waitConnected(2000).then(() => undefined) : Promise.reject(new Error("not connected"))) });
const sent = (cmd: string): Array<Record<string, unknown>> => plugin.received.filter((r) => r.name === cmd).map((r) => r.payload as Record<string, unknown>);
const lastExport = (): Record<string, unknown> => sent("export_preview").at(-1) ?? {};

beforeEach(() => {
  bridge = true;
  settings = new PageSettings(client, { LOCALAPPDATA: path.join(tmp, "local") });
  previews = new PreviewService(client, { previewDir: path.join(tmp, "previews") });
  lr.prefs = { ...defaultSimPrefs(), long_edge: 1000, quality: 80 };
  clean();
});

describe("lr_get_preview without a long_edge", () => {
  it("has the page's size and quality, read again for each preview", async () => {
    const tools = make(settings);
    const { json } = await tools.getPreview({});
    expect(json).toMatchObject({ width: 1000, long_edge_from: "page" });
    expect(lastExport()).toMatchObject({ long_edge: 1000, quality: 80 });
    lr.prefs = { ...defaultSimPrefs(), long_edge: 1200, quality: 70 };
    expect((await tools.getPreview({})).json).toMatchObject({ width: 1200 });
  });

  it("gives way to a long_edge in the call, the page's quality staying", async () => {
    expect((await make(settings).getPreview({ long_edge: 900 })).json).toMatchObject({ width: 900, long_edge_from: "argument" });
    expect(lastExport()).toMatchObject({ long_edge: 900, quality: 80 });
  });

  it("is 1600 without a page", async () => {
    expect((await make(null).getPreview({})).json).toMatchObject({ width: 1600, long_edge_from: "default" });
  });

  it("sizes a fast preview and a region by the page too", async () => {
    const tools = make(settings);
    await tools.getPreview({ quality: "fast" });
    expect(sent("thumbnail_preview")).toEqual([expect.objectContaining({ long_edge: 1000 })]);
    const { json } = await tools.getPreview({ region: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } });
    expect(Math.max(Number(json["width"]), Number(json["height"]))).toBe(1000);
    expect(lastExport()).toMatchObject({ quality: 80 });
  });

  it("leaves the contact sheet at its own size", async () => {
    const tools = make(settings);
    await tools.call(getContactSheet, { uuids: [lr.uuid] });
    expect(lastExport()).toMatchObject({ long_edge: SHEET_CELL_LONG_EDGE });
  });

  it("has the session's size in a session, and the next step does not render the photo again first", async () => {
    const tools = make(settings);
    const begun = (await tools.beginSession({ long_edge: 1300, return_image: "none" })).json;
    const session_id = String(begun["session_id"]);
    expect((await tools.getPreview({ session_id })).json).toMatchObject({ width: 1300, long_edge_from: "session" });
    const before = lr.exports;
    const step = (await tools.step({ session_id, settings: { exposure: 0.1 }, rationale: "t", return_image: "none" })).json;
    expect(lr.exports - before).toBe(1);
    expect(step["metrics_refreshed"]).toBeUndefined();
  });
});

describe("the Lightroom checks", () => {
  it("pass on the simulated Lightroom, the session one included", async () => {
    const tools = make(null);
    const gate = { ready: () => client.waitConnected(2000), release: () => Promise.resolve() } as unknown as BridgeGate;
    const lightroom: Lightroom = { gate, client, tools, map, previews };
    plugin.handlers.set("select_photo", () => ({ ok: true, payload: { uuid: lr.uuid, local_id: 1 } }));
    const place = { root: tmp, out: path.join(tmp, "out"), fixtures: tmp, say: () => undefined };
    const out = await attempt((kit) => kit.step("session", () => sessionSized(kit, { uuid: lr.uuid, filename: "a", path: "a" })), place, () => null, () => lightroom);
    expect(out).toMatchObject({ status: "WORKED" });
  });

  it("know new status files from old ones, and keep none of their text", () => {
    const dir = path.join(tmp, "status");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "status.txt"), "x");
    writeFileSync(path.join(dir, "system-info.txt"), "secret ".repeat(50));
    const seen = statusFiles(Date.now(), dir);
    expect(Object.values(seen.checks)).toEqual([true, true, true]);
    expect(JSON.stringify(seen)).not.toContain("secret");
    utimesSync(path.join(dir, "system-info.txt"), 1, 1);
    expect(statusFiles(Date.now(), dir).checks["system-info.txt is new"]).toBe(false);
    expect(statusFiles(Date.now(), path.join(tmp, "none")).checks["status.txt is new"]).toBe(false);
  });
});
