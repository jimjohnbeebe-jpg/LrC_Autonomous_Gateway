// Issue #208: the engine's server is MCP SDK v2, but clients in the field (Claude Desktop, Claude Code,
// OpenCode, Codex...) may still be built on v1 [inference]. This drives the v2 server with the v1 SDK's own Client
// (@modelcontextprotocol/sdk 1.32.2, an engine devDependency) over v1's InMemoryTransport: initialize,
// tools/list (the tools of __snapshots__/tools-list.json) and tools/call (a result, and an isError
// result with our ToolError shape). In memory, not stdio: a v1 transport's serverSide has the message
// interface a v2 server connects to, so no child process is needed and the test needs no Lightroom.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { createServer, ENGINE_VERSION, type Tools } from "../src/mcp/index.js";

type Content = Array<{ type: string; text?: string }>;

it("lets an MCP SDK v1 client initialize, list the tools and call tools on the v2 server", async () => {
  // lr_help is static text; an unknown tool is refused before any Tools method but recordRejected.
  const tools = { recordRejected: () => undefined } as unknown as Tools;
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  // v1 and v2 declare their Transport types separately; the message interface is the same.
  await createServer(tools).connect(serverSide as never);
  const client = new Client({ name: "v1-client", version: "0" });
  try {
    await client.connect(clientSide);
    expect(client.getServerVersion()).toMatchObject({ name: "lrc-avg", version: ENGINE_VERSION });
    expect(client.getServerCapabilities()).toHaveProperty("tools");
    expect(client.getInstructions()).toEqual(expect.stringContaining("lr_help"));

    const pinned = JSON.parse(readFileSync(fileURLToPath(new URL("./__snapshots__/tools-list.json", import.meta.url)), "utf8")) as Array<{ name: string }>;
    const { tools: listed } = await client.listTools();
    expect(pinned).toHaveLength(115); // issue #398's lr_edit_in; issue #399's lr_read_sidecar; issue #482's three memory tools; issue #360's lr_set_hdr; issue #427's lr_match_color; issue #407's lr_review_renders; issue #378's lr_redo_last_step; issue #418's lr_undo_marks; issue #403's lr_lock_photos; 37, issue #214's eight, issue #215's six, issue #216's one, issue #218's nine, issue #217's lr_delete_empty_masks and the three of decisions D1-D3, issue #115's lr_crop, lr_get_contact_sheet; issue #330 lr_create_metadata_preset; issue #356 lr_set_reflection_removal; issue #367 lr_client_favorites; issue #426 lr_balance_mask; issue #376 lr_edit_keyword; issue #400 lr_inspect_mask; issue #372 lr_spot_variations; issue #358 lr_show_photos; issue #375 lr_set_library_filter; issue #373 lr_remove_people
    expect(listed.map((t) => t.name)).toEqual(pinned.map((t) => t.name));
    expect(listed.every((t) => t.inputSchema.type === "object")).toBe(true);

    const help = await client.callTool({ name: "lr_help", arguments: {} });
    expect(help.isError).toBeFalsy();
    expect(JSON.parse(String((help.content as Content).find((c) => c.type === "text")?.text))).toMatchObject({ help: expect.any(String) });

    const unknown = await client.callTool({ name: "lr_no_such_tool", arguments: {} });
    expect(unknown.isError).toBe(true);
    expect(JSON.parse(String((unknown.content as Content)[0]?.text))).toMatchObject({ ok: false, error: { code: "UNKNOWN_TOOL", recoverable: false } });
  } finally {
    await client.close();
  }
});
