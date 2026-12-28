// Approved catalogs (issue #354): a tool that can change something asks the plugin once and is refused whole; reads work;
// lr_help and lr_get_catalog_info say what is on the list; the plugin's list of reads is the engine's. The rule itself is the
// plugin's (plugin\spec\CatalogGuard_spec.lua); here it is a stand-in.

import { readFileSync } from "node:fs";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMMANDS } from "../src/bridge/index.js";
import { HELP_WAIT_MS } from "../src/mcp/catalog-guard.js";
import { createServer } from "../src/mcp/index.js";
import { READS } from "../src/mcp/write-record.js";
import { avgPlugin } from "./helpers/lua-code.js";
import { client, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const OPEN = "D:\\Photos\\Main.lrcat";
const TEST = "E:\\Test.lrcat";
let state: Record<string, unknown>;

/** A tool called over MCP, as an AI app does: only there is a tool known to change something (server.ts). */
async function call(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(tools).connect(serverSide);
  const mcp = new Client({ name: "guard", version: "0" });
  await mcp.connect(clientSide);
  const res = await mcp.callTool({ name, arguments: args });
  await mcp.close();
  const json = JSON.parse(String((res.content as Array<{ type: string; text?: string }>).find((c) => c.type === "text")?.text)) as Record<string, unknown>;
  return (json["error"] as Record<string, unknown> | undefined) ?? json;
}

/** Lightroom runs a plugin with the list (`true`) or an older one. */
const withPlugin = (guard: boolean): void => {
  const hello = client.hello() as NonNullable<ReturnType<typeof client.hello>>;
  vi.spyOn(client, "hello").mockReturnValue({ ...hello, ...(guard ? { catalog_guard: true } : {}) });
};

beforeEach(async () => {
  await client.waitConnected(2000);
  state = { path: OPEN, limited: true, allowed: false, catalogs: [TEST] };
  plugin.handlers.set("catalog_guard", () => ({ ok: true, payload: state }));
  plugin.handlers.set("set_rating", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], rating: p["rating"] } }));
});

describe("approved catalogs", () => {
  it("refuses a tool that can change something before any other command, naming both catalogs and the page", async () => {
    withPlugin(true);
    const e = await call("lr_set_rating", { uuids: ["SIM-LIB-1", "SIM-LIB-2"], rating: 3 });
    expect(e).toMatchObject({ code: "CATALOG_NOT_ALLOWED", recoverable: false, details: { open_catalog: OPEN, approved: [TEST] } });
    for (const part of [OPEN, TEST, "Plug-in Manager"]) expect(e["message"]).toContain(part);
    expect(sent("catalog_guard")).toEqual([{}]);
    expect(sent("set_rating")).toEqual([]);
    expect(await call("lr_begin_session")).toMatchObject({ code: "CATALOG_NOT_ALLOWED" });
    expect(sent("create_snapshot")).toEqual([]);
  });

  it("asks nothing for a tool that only reads", async () => {
    withPlugin(true);
    expect((await call("lr_search_photos"))["code"]).toBeUndefined();
    expect(sent("catalog_guard")).toEqual([]);
  });

  it("lets the change through in an approved catalog, and without a list", async () => {
    withPlugin(true);
    for (const s of [{ path: OPEN, limited: true, allowed: true, catalogs: [OPEN] }, { path: OPEN, limited: false, allowed: true, catalogs: [] }]) {
      state = s;
      expect((await call("lr_set_rating", { uuids: ["SIM-LIB-1"], rating: 3 }))["code"]).toBeUndefined();
    }
    expect(sent("set_rating")).toHaveLength(2);
  });

  it("says why when the list cannot be used", async () => {
    withPlugin(true);
    state = { path: OPEN, limited: true, allowed: false, catalogs: [], problem: '"Main" is not a full path' };
    expect((await call("lr_set_rating", { uuids: ["SIM-LIB-1"], rating: 3 }))["message"]).toContain('cannot be used: "Main" is not a full path');
  });

  it("works as before with an older plugin, which has no list", async () => {
    withPlugin(false);
    expect((await call("lr_set_rating", { uuids: ["SIM-LIB-1"], rating: 3 }))["code"]).toBeUndefined();
    expect(sent("catalog_guard")).toEqual([]);
    expect((await call("lr_help"))["approved_catalogs"]).toMatchObject({ known: false });
  });

  it("passes the plugin's own refusal on under the same code", async () => {
    plugin.handlers.set("set_rating", () => ({ ok: false, error: { code: "catalog_not_allowed", message: "Nothing was changed.", recoverable: false } }));
    withPlugin(false);
    expect(JSON.stringify(await call("lr_set_rating", { uuids: ["SIM-LIB-1"], rating: 3 }))).toContain("CATALOG_NOT_ALLOWED");
  });

  it("can still end an edit whose catalog is no longer approved", async () => {
    withPlugin(true);
    state = { path: OPEN, limited: false, allowed: true, catalogs: [] };
    expect((await call("lr_begin_session", { return_image: "none" }))["session_id"]).toBeDefined();
    state = { path: OPEN, limited: true, allowed: false, catalogs: [TEST] };
    expect(await call("lr_step", { settings: { exposure: 0.1 }, rationale: "x" })).toMatchObject({ code: "CATALOG_NOT_ALLOWED" });
    expect((await call("lr_end_session", { outcome: "abandon" }))["code"]).toBeUndefined();
  });

  it("is told by lr_help and lr_get_catalog_info", async () => {
    withPlugin(true);
    const told = { known: true, limited: true, open_catalog_approved: false, approved: [TEST], note: expect.stringMatching(/refused/) };
    expect((await call("lr_help"))["approved_catalogs"]).toMatchObject(told);
    plugin.handlers.set("get_catalog_info", () => ({ ok: true, payload: { path: OPEN, platform: "windows", guard: state } }));
    expect((await call("lr_get_catalog_info"))["approved_catalogs"]).toMatchObject(told);
  });

  it("does not keep lr_help waiting for a Lightroom that does not answer", async () => {
    withPlugin(true);
    plugin.handlers.set("catalog_guard", () => new Promise(() => undefined));
    const started = performance.now();
    const help = await call("lr_help");
    expect(performance.now() - started).toBeLessThan(HELP_WAIT_MS + 1500);
    expect(help["help"]).toEqual(expect.any(String));
    expect(help["approved_catalogs"]).toMatchObject({ known: false });
  });
});

describe("the plugin's list of commands that only read (CatalogGuard.lua READS)", () => {
  it("is the engine's, and clear_pending_ai, which only forgets a note of the plugin's own", () => {
    const lua = /CatalogGuard\.READS = \{([\s\S]*?)\n\}/.exec(readFileSync(path.join(avgPlugin, "CatalogGuard.lua"), "utf8"))?.[1] ?? "";
    const names = [...lua.replace(/--.*/g, "").matchAll(/"([^"]+)"/g)].map((m) => m[1] as string);
    expect(names.sort()).toEqual([...READS, "clear_pending_ai"].sort());
    expect(names.filter((n) => !(n in COMMANDS))).toEqual([]);
  });

  it("holds no bridge command that could change the user's list", () => {
    const lua = readFileSync(path.join(avgPlugin, "CatalogGuard.lua"), "utf8");
    expect(lua).not.toMatch(/prefsForPlugin\(\)\s*\[[^\]]*\]\s*=[^=]/);
  });
});
