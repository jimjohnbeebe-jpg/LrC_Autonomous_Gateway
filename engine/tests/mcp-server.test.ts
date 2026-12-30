// The MCP server (src/mcp/server.ts) through a real MCP client over the SDK's in-memory transport:
// tool list, argument validation, content blocks and structured errors (PRD NFR-7).

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BridgeClient } from "../src/bridge/index.js";
import { IntentLibrary } from "../src/intents/index.js";
import { createServer, ENGINE_VERSION, Tools } from "../src/mcp/index.js";
import { loadDefaultParamMap } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { ToolLog } from "../src/log/index.js";
import { FakePlugin, type FakeHandler } from "./helpers/fake-plugin.js";
import { LightroomSim } from "./helpers/lightroom-sim.js";

type Content = Array<{ type: string; text?: string; data?: string; mimeType?: string }>;

let plugin: FakePlugin;
let bridge: BridgeClient;
let lr: LightroomSim;
let tmp: string;
let logDir: string;
let mcp: Client;

beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-mcp-"));
  logDir = path.join(tmp, "logs");
  const previewDir = path.join(tmp, "previews");
  mkdirSync(previewDir);
  plugin = await FakePlugin.start();
  lr = new LightroomSim(previewDir);
  lr.install(plugin);
  bridge = new BridgeClient({ commandPort: plugin.commandPort, eventPort: plugin.eventPort, connectGapMs: 5, reconnectMs: 30, readToken: () => plugin.token });
  bridge.start();
  const tools = new Tools({
    client: bridge,
    map: loadDefaultParamMap(),
    previews: new PreviewService(bridge, { previewDir }),
    intents: new IntentLibrary({ map: loadDefaultParamMap(), userDir: path.join(tmp, "intents") }),
    sessionLogDir: path.join(tmp, "sessions"),
    engineVersion: ENGINE_VERSION,
    ensureBridge: () => bridge.waitConnected(2000).then(() => undefined),
    historyPrefix: "AVG test",
    log: new ToolLog(logDir),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(tools, { progressMs: 20 }).connect(serverSide);
  mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(clientSide);
});

afterEach(async () => {
  await mcp.close();
  bridge.stop();
  await plugin.close();
  rmSync(tmp, { recursive: true, force: true });
});

const textOf = (content: Content): Record<string, unknown> => {
  const text = content.find((c) => c.type === "text")?.text;
  return JSON.parse(String(text)) as Record<string, unknown>;
};

describe("mcp server", () => {
  it("names itself lrc-avg with the engine version, which matches package.json", () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")) as { version: string };
    expect(ENGINE_VERSION).toBe(pkg.version);
    expect(mcp.getServerVersion()).toMatchObject({ name: "lrc-avg", version: ENGINE_VERSION });
  });

  it("lists the Phase 3 tools, the Phase 4 ones, lr_approve_pass (Phase 5), the catalog, mask and file tools (Phase 6), without the temporary lr_set_settings", async () => {
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "lr_add_to_collection",
      "lr_apply_auto",
      "lr_apply_denoise",
      "lr_apply_preset",
      "lr_apply_snapshot",
      "lr_approve_pass",
      "lr_begin_session",
      "lr_compare_presets",
      "lr_create_checkpoint",
      "lr_create_collection",
      "lr_create_mask",
      "lr_create_preset_from_active",
      "lr_create_snapshot",
      "lr_create_virtual_copies",
      "lr_crop",
      "lr_delete_intent",
      "lr_delete_mask",
      "lr_delete_snapshot",
      "lr_edit_collection",
      "lr_edit_mask",
      "lr_end_session",
      "lr_export_photos",
      "lr_export_preset",
      "lr_get_active_photo_context",
      "lr_get_intent",
      "lr_get_memory",
      "lr_remember",
      "lr_review_memory",
      "lr_get_metadata",
      "lr_get_metrics",
      "lr_get_photo_stats",
      "lr_get_preset",
      "lr_get_preview",
      "lr_get_selected_photos",
      "lr_get_session_log",
      "lr_help",
      "lr_import_photos",
      "lr_list_collections",
      "lr_list_intents",
      "lr_list_keywords",
      "lr_balance_mask",
      "lr_list_masks",
      "lr_list_presets",
      "lr_list_snapshots",
      "lr_match_color",
      "lr_probe",
      "lr_review_renders",
      "lr_redo_last_step",
      "lr_reset",
      "lr_delete_empty_masks",
      "lr_save_intent",
      "lr_search_photos",
      "lr_select_variant",
      "lr_set_flag",
      "lr_set_gps",
      "lr_set_iptc",
      "lr_set_keywords",
      "lr_set_process_version",
      "lr_get_develop_range",
      "lr_update_ai_settings",
      "lr_set_rating",
      "lr_set_regions",
      "lr_step",
      "lr_sync_series",
      // Issue #218 (plugin 1.5.0).
      "lr_set_color_label",
      "lr_create_smart_collection",
      "lr_delete_collection",
      "lr_list_folders",
      "lr_rename_keyword",
      "lr_remove_keyword_subtree",
      "lr_export_metadata",
      "lr_set_ai_metadata",
      "lr_get_ai_metadata",
      // Decisions D1-D3 of epic #207 (plugin 1.7.0).
      "lr_set_develop_settings",
      "lr_undo_last_step",
      "lr_remove_photos",
      // Issue #309.
      "lr_create_metadata_preset",
      "lr_apply_metadata_preset",
      "lr_set_keyword_synonyms",
      // Issue #358.
      "lr_show_photos",
      // Issue #376.
      "lr_edit_keyword",
      // Issues #111, #112.
      "lr_get_contact_sheet",
      // Issue #375.
      "lr_set_library_filter",
      // Issue #309 group 1.
      "lr_get_catalog_info",
      "lr_rotate_photos",
      "lr_smart_previews",
      // Issue #309 group 2.
      "lr_edit_point_colors",
      "lr_set_lens_blur",
      "lr_spots",
      "lr_remove_people",
      "lr_spot_variations",
      "lr_set_upright_guides",
      "lr_create_mask_batch",
      "lr_compare_edits",
      "lr_inspect_mask",
      "lr_summarize_develop_settings",
      // Issue #309 group 3.
      "lr_browse_files",
      "lr_read_sidecar",
      "lr_find_duplicates",
      "lr_suggest_corrections",
      "lr_segment_scenes",
      "lr_sync_scenes",
      "lr_audit_exports",
      // Issue #309 group 3, part B.
      "lr_client_favorites",
      "lr_list_export_presets",
      "lr_get_publish_status",
      "lr_publish_collection",
      // Issue #398.
      "lr_edit_in",
      // Issue #309 group 4.
      "lr_audit_catalog",
      "lr_get_write_status",
      // Issue #356.
      "lr_set_reflection_removal",
      // Issue #422.
      "lr_set_enhance",
      "lr_check_print_size",
      // Issue #418.
      "lr_undo_marks",
      // Issue #403.
      "lr_lock_photos",
      // Issue #360.
      "lr_set_hdr",
    ].sort());
    const sync = tools.find((t) => t.name === "lr_sync_series");
    expect(sync?.inputSchema.required).toEqual(["source", "targets", "adaptive_exposure"]);
    const preset = tools.find((t) => t.name === "lr_create_preset_from_active");
    expect(preset?.inputSchema.required).toEqual(["name"]);
    expect(preset?.description).toMatch(/only after it restarts/);
    const save = tools.find((t) => t.name === "lr_save_intent");
    expect(save?.inputSchema.required).toEqual(["intent", "confirmed"]);
    const approve = tools.find((t) => t.name === "lr_approve_pass");
    expect(approve?.inputSchema.required).toEqual(["confirmed"]); // session_id may be left out (issue #164)
    expect(approve?.description).toMatch(/ONLY after the user approved/);
    expect(save?.description).toMatch(/ONLY call this after the user has explicitly approved/);
    // Issue #108: an intent is optional and the user's request comes first; user intents can be deleted.
    const begin = tools.find((t) => t.name === "lr_begin_session");
    expect(begin?.inputSchema.required ?? []).not.toContain("intent_id");
    expect(begin?.description).toMatch(/THE USER'S REQUEST COMES FIRST/);
    const del = tools.find((t) => t.name === "lr_delete_intent");
    expect(del?.inputSchema.required).toEqual(["id", "confirmed"]);
    expect(del?.description).toMatch(/ONLY call this after the user has explicitly approved/);
    const step = tools.find((t) => t.name === "lr_step");
    expect(step?.inputSchema.required).toEqual(["rationale"]); // `settings` or `from_passes` (issue #407)
    expect(step?.description).toMatch(/CHANGE for numeric sliders/);
    const gps = tools.find((t) => t.name === "lr_set_gps");
    expect(gps?.inputSchema.required).toEqual(["uuids"]);
    expect(tools.find((t) => t.name === "lr_set_keywords")?.description).toMatch(/A plain name always means the top-level keyword/);
  });

  it("returns the preview as an image block followed by the JSON text block", async () => {
    const res = await mcp.callTool({ name: "lr_get_preview", arguments: {} });
    const content = res.content as Content;
    expect(res.isError).toBeFalsy();
    expect(content.map((c) => c.type)).toEqual(["image", "text"]);
    expect(content[0]?.mimeType).toBe("image/jpeg");
    expect(Buffer.from(String(content[0]?.data), "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(textOf(content)).toMatchObject({ ok: true, uuid: "SIM-UUID", preview_source: "export" });
  });

  it("runs a session over MCP: begin, one step, end with revert", async () => {
    const exposure = lr.settings["Exposure2012"];
    const begin = await mcp.callTool({ name: "lr_begin_session", arguments: { intent_id: "neutral_technical_correction", max_passes: 2 } });
    expect(begin.isError).toBeFalsy();
    const started = textOf(begin.content as Content) as { session_id: string; pass: string };
    expect(started.pass).toBe("0/2");
    expect((begin.content as Content).map((c) => c.type)).toEqual(["image", "text"]);
    const step = await mcp.callTool({
      name: "lr_step",
      arguments: { session_id: started.session_id, settings: { exposure: 0.3 }, rationale: "a little brighter", return_image: "before_after" },
    });
    expect(step.isError).toBeFalsy();
    expect(textOf(step.content as Content)).toMatchObject({ ok: true, pass: "1/2", applied: [expect.objectContaining({ name: "exposure", delta: 0.3 })] });
    const end = await mcp.callTool({ name: "lr_end_session", arguments: { session_id: started.session_id, outcome: "revert" } });
    expect(textOf(end.content as Content)).toMatchObject({ ok: true, outcome: "revert", revert: { differing: [] } });
    expect(lr.settings["Exposure2012"]).toBe(exposure);
  });

  it("returns tool failures as isError with {code, message, recoverable}", async () => {
    const res = await mcp.callTool({ name: "lr_step", arguments: { session_id: "nope", settings: { exposure: 0.1 }, rationale: "x" } });
    expect(res.isError).toBe(true);
    const body = textOf(res.content as Content);
    expect(body["ok"]).toBe(false);
    expect(body["error"]).toMatchObject({ code: "SESSION_NOT_ACTIVE", recoverable: true });
    expect(String((body["error"] as { message: string }).message)).not.toMatch(/\n\s+at /); // no stack
  });

  it("sends progress notifications, rising, while a call runs when the client asked for them (issue #59, PR C step 2d)", async () => {
    const real = plugin.handlers.get("get_context") as FakeHandler;
    plugin.handlers.set("get_context", async (p, id) => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return real(p, id);
    });
    const seen: number[] = [];
    const res = await mcp.callTool({ name: "lr_get_active_photo_context", arguments: {} }, { onprogress: (p) => void seen.push(p.progress) });
    expect(res.isError).toBeFalsy();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen).toEqual(seen.map((_, i) => i + 1));
  });

  it("logs whether each call carried a progressToken (issue #136)", async () => {
    await mcp.callTool({ name: "lr_get_active_photo_context", arguments: {} }, { onprogress: () => undefined });
    await mcp.callTool({ name: "lr_get_active_photo_context", arguments: {} });
    const logged = readdirSync(logDir).flatMap((f) => readFileSync(path.join(logDir, f), "utf8").trim().split("\n"));
    expect(logged.map((l) => JSON.parse(l) as { tool: string; progress_token?: boolean })).toEqual([
      expect.objectContaining({ tool: "lr_get_active_photo_context", progress_token: true }),
      expect.objectContaining({ tool: "lr_get_active_photo_context", progress_token: false }),
    ]);
  });

  it("lists and returns the bundled intents without Lightroom, and refuses an unconfirmed save", async () => {
    const list = await mcp.callTool({ name: "lr_list_intents", arguments: {} });
    const listed = textOf(list.content as Content) as { intents: Array<{ id: string; source: string }> };
    expect(listed.intents).toHaveLength(14);
    expect(listed.intents.every((i) => i.source === "bundled")).toBe(true);
    const got = await mcp.callTool({ name: "lr_get_intent", arguments: { id: "landscape_golden_hour" } });
    expect(textOf(got.content as Content)).toMatchObject({ ok: true, source: "bundled", intent: { profile: { raw: "Adobe Landscape", rendered: "Color" } } });
    const missing = await mcp.callTool({ name: "lr_get_intent", arguments: { id: "no_such_intent" } });
    expect(textOf(missing.content as Content)).toMatchObject({ ok: false, error: { code: "INTENT_NOT_FOUND", recoverable: false } });
    const unconfirmed = await mcp.callTool({ name: "lr_save_intent", arguments: { intent: { id: "x" }, confirmed: false } });
    expect(textOf(unconfirmed.content as Content)).toMatchObject({ ok: false, error: { code: "NOT_CONFIRMED" } });
    const noFlag = await mcp.callTool({ name: "lr_save_intent", arguments: { intent: { id: "x" } } });
    expect(textOf(noFlag.content as Content)).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENTS" } });
    expect(plugin.received.filter((r) => r.name !== "hello" && r.name !== "ping")).toEqual([]);
  });

  it("refuses invalid arguments before the tool runs, with the structured error body, and logs them", async () => {
    const res = await mcp.callTool({ name: "lr_step", arguments: { session_id: "s", settings: {}, rationale: "x" } });
    expect(res.isError).toBe(true);
    const body = textOf(res.content as Content);
    expect(body).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENTS", recoverable: false } });
    expect(String((body["error"] as { message: string }).message)).toMatch(/settings: settings must name at least one parameter/);
    const edge = await mcp.callTool({ name: "lr_get_preview", arguments: { long_edge: 5000 } });
    expect(textOf(edge.content as Content)).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENTS" } });
    expect(plugin.received.filter((r) => r.name === "apply_settings" || r.name === "export_preview")).toEqual([]);
    const logged = readdirSync(logDir).flatMap((f) => readFileSync(path.join(logDir, f), "utf8").trim().split("\n"));
    expect(logged.map((l) => JSON.parse(l) as { tool: string; ok: boolean; error?: { code: string } })).toEqual([
      expect.objectContaining({ tool: "lr_step", ok: false, error: expect.objectContaining({ code: "INVALID_ARGUMENTS" }) }),
      expect.objectContaining({ tool: "lr_get_preview", ok: false, error: expect.objectContaining({ code: "INVALID_ARGUMENTS" }) }),
    ]);
  });

  it("answers an unknown tool, lr_set_settings included now, with UNKNOWN_TOOL", async () => {
    const res = await mcp.callTool({ name: "lr_set_settings", arguments: {} });
    expect(textOf(res.content as Content)).toMatchObject({ ok: false, error: { code: "UNKNOWN_TOOL" } });
  });

  it("advertises the argument limits it enforces", async () => {
    const { tools } = await mcp.listTools();
    const preview = tools.find((t) => t.name === "lr_get_preview");
    expect(preview?.inputSchema.properties?.["long_edge"]).toMatchObject({ type: "integer", minimum: 800, maximum: 1920 });
    expect(preview?.annotations).toMatchObject({ readOnlyHint: true });
  });
});
