// Tool profiles (issue #165, epic #207 decision D6; src/mcp/profiles.ts): which tools the server lists and
// accepts, picked by LRC_AVG_TOOLS; the setup's --tools and the .mcpb manifest that write it.

import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildManifest } from "../src/devtools/mcpb-manifest.js";
import { createServer, ENGINE_VERSION, TOOL_DEFS, type Tools } from "../src/mcp/index.js";
import { TOOL_GROUPS } from "../src/mcp/defs-shared.js";
import { DEFAULT_PROFILE, EDIT_TOOLS, PROFILE_ENV, PROFILES, READ_ONLY_ENV, readOnlyMode, toolProfile } from "../src/mcp/profiles.js";
import { engineEntry, isToolProfile, planConfig, READ_ONLY_SWITCH, SERVER_NAME, TOOL_PROFILES, TOOLS_ENV } from "../src/setup/desktop-config.js";
import { runSetup } from "../src/setup/setup-run.js";

type Text = Array<{ type: string; text?: string }>;
const stub = { recordRejected: () => undefined, recordPending: () => undefined, progressNote: () => null } as unknown as Tools;

async function connect(): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(stub).connect(serverSide);
  const client = new Client({ name: "profiles", version: "0" });
  await client.connect(clientSide);
  return client;
}

async function call(client: Client, name: string): Promise<{ isError: boolean; json: Record<string, unknown> }> {
  const res = await client.callTool({ name, arguments: {} });
  const text = (res.content as Text).find((c) => c.type === "text")?.text;
  return { isError: res.isError === true, json: JSON.parse(String(text)) as Record<string, unknown> };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the profiles", () => {
  it("names only registered tools in the edit profile, once each", () => {
    const registered = new Set(TOOL_DEFS.map((d) => d.name));
    expect(EDIT_TOOLS.filter((n) => !registered.has(n))).toEqual([]);
    expect(new Set(EDIT_TOOLS).size).toBe(EDIT_TOOLS.length);
  });

  it("reads LRC_AVG_TOOLS in any letter case; unset or unknown gives full", () => {
    expect(DEFAULT_PROFILE).toBe("full");
    expect(toolProfile({})).toEqual({ name: "full" });
    expect(toolProfile({ [PROFILE_ENV]: " Edit " })).toEqual({ name: "edit" });
    expect(toolProfile({ [PROFILE_ENV]: "small" })).toEqual({ name: "full", ignored: "small" });
  });

  it("has the setup's copy of the variable and values equal to the engine's", () => {
    expect(TOOLS_ENV).toBe(PROFILE_ENV);
    expect(READ_ONLY_SWITCH).toBe(READ_ONLY_ENV);
    expect([...TOOL_PROFILES]).toEqual([...PROFILES]);
  });
});

describe("the groups (issue #366)", () => {
  const listed = async (value: string): Promise<string[]> => {
    vi.stubEnv(PROFILE_ENV, value);
    const client = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name);
    await client.close();
    return names;
  };

  it("puts every tool in at least one known group, and leaves no group empty", () => {
    const known = new Set<string>(["core", ...TOOL_GROUPS]);
    expect(TOOL_DEFS.filter((d) => d.groups.length === 0 || d.groups.some((g) => !known.has(g))).map((d) => d.name)).toEqual([]);
    expect(TOOL_GROUPS.filter((g) => !TOOL_DEFS.some((d) => d.groups.includes(g)))).toEqual([]);
  });

  it("reads several names in any order, drops the unknown ones and reports them; full wins", () => {
    expect(toolProfile({ [PROFILE_ENV]: "Library, edit" })).toEqual({ name: "edit,library" });
    expect(toolProfile({ [PROFILE_ENV]: "edit,libary" })).toEqual({ name: "edit", ignored: "libary" });
    expect(toolProfile({ [PROFILE_ENV]: "culling,full" })).toEqual({ name: "full" });
    expect(toolProfile({ [PROFILE_ENV]: "core" })).toEqual({ name: "full", ignored: "core" });
    expect(toolProfile({ [PROFILE_ENV]: " , " })).toEqual({ name: "full" });
  });

  it.each([...TOOL_GROUPS])("lists exactly the %s tools and the core ones, lr_help included", async (group) => {
    const names = await listed(group);
    expect(names).toEqual(TOOL_DEFS.filter((d) => d.groups.includes(group) || d.groups.includes("core")).map((d) => d.name));
    expect(names).toContain("lr_help");
    expect(names.length).toBeLessThan(TOOL_DEFS.length);
  });

  it("adds a group to edit without losing an edit tool", async () => {
    const names = await listed("edit,culling");
    expect(EDIT_TOOLS.filter((n) => !names.includes(n))).toEqual([]);
    expect(names).toContain("lr_get_contact_sheet");
    expect(names).not.toContain("lr_export_photos");
  });

  it("names the group a missing tool is in, and lr_help the groups in force", async () => {
    vi.stubEnv(PROFILE_ENV, "edit,culling");
    const client = await connect();
    expect(JSON.stringify((await call(client, "lr_export_photos")).json)).toMatch(/LRC_AVG_TOOLS=edit,culling,files to add its group/);
    expect((await call(client, "lr_help")).json["tool_profile"]).toMatchObject({ name: "edit,culling", tools: expect.stringMatching(/groups edit, culling/) });
    await client.close();
  });
});

describe("the server under a profile", () => {
  it("lists every registered tool by default, and lr_help says full", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOL_DEFS.map((d) => d.name));
    expect((await call(client, "lr_help")).json["tool_profile"]).toMatchObject({ name: "full", tools: expect.stringMatching(/^every tool, except/) });
    await client.close();
  });

  it("lists only the edit tools under edit, refuses the others naming the full profile, and lr_help lists them", async () => {
    vi.stubEnv(PROFILE_ENV, "edit");
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...EDIT_TOOLS].sort());
    const refused = await call(client, "lr_search_photos");
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.json)).toMatch(/UNKNOWN_TOOL.*in the full profile, not in \\"edit\\": LRC_AVG_TOOLS=full/);
    expect((await call(client, "lr_help")).json["tool_profile"]).toMatchObject({ name: "edit", tools: [...EDIT_TOOLS] });
    await client.close();
  });

  it("serves full for an unknown value and says so in lr_help", async () => {
    vi.stubEnv(PROFILE_ENV, "small");
    const client = await connect();
    expect((await client.listTools()).tools).toHaveLength(TOOL_DEFS.length);
    expect((await call(client, "lr_help")).json["tool_profile"]).toMatchObject({ name: "full", ignored: expect.stringMatching(/"small" is not a profile/) });
    await client.close();
  });
});

describe("read-only mode (issue #285)", () => {
  it("takes true, 1, false, 0 and nothing, and throws on anything else, which stops the start", async () => {
    expect(["true", " 1 ", "TRUE"].map((v) => readOnlyMode({ [READ_ONLY_ENV]: v }))).toEqual([true, true, true]);
    expect([{}, { [READ_ONLY_ENV]: "" }, { [READ_ONLY_ENV]: "false" }, { [READ_ONLY_ENV]: "0" }].map((e) => readOnlyMode(e))).toEqual([false, false, false, false]);
    vi.stubEnv(READ_ONLY_ENV, "yes");
    expect(() => readOnlyMode()).toThrow(/LRC_AVG_READ_ONLY="yes"/);
    await expect(connect()).rejects.toThrow(/does not start/);
  });

  it.each([...PROFILES])("lists only the tools that change nothing under %s, and refuses the others before the bridge", async (profile) => {
    vi.stubEnv(PROFILE_ENV, profile);
    vi.stubEnv(READ_ONLY_ENV, "true");
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.filter((t) => t.annotations?.readOnlyHint !== true)).toEqual([]);
    for (const name of ["lr_export_photos", "lr_begin_session", "lr_step", "lr_create_preset_from_active", "lr_set_rating", "lr_save_intent", "lr_smart_previews", "lr_compare_edits"]) {
      const refused = await call(client, name);
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused.json)).toMatch(/READ_ONLY_MODE.*LRC_AVG_READ_ONLY/);
    }
    expect((await call(client, "lr_help")).json).toMatchObject({ tool_profile: { name: profile }, read_only: { on: true } });
    await client.close();
  });
});

describe("what writes the profile", () => {
  const entry = engineEntry("C:\\x\\main.js", "C:\\node.exe");

  it("keeps an existing entry's read-only switch when the setup runs again, with --tools too", () => {
    const locked = { mcpServers: { [SERVER_NAME]: { ...entry, env: { [READ_ONLY_SWITCH]: "true" } } } };
    expect(planConfig(locked, entry)).toMatchObject({ unchanged: true });
    const edit = engineEntry("C:\\x\\main.js", "C:\\node.exe", { [TOOLS_ENV]: "edit" });
    expect(planConfig(locked, edit).updated.mcpServers?.[SERVER_NAME]).toMatchObject({ env: { [TOOLS_ENV]: "edit", [READ_ONLY_SWITCH]: "true" } });
  });

  it("keeps an existing entry's profile when the setup runs again without --tools, and sets it with --tools", () => {
    const chosen = { ...entry, env: { [TOOLS_ENV]: "edit" } };
    expect(planConfig({ mcpServers: { [SERVER_NAME]: chosen } }, entry)).toMatchObject({ unchanged: true });
    const full = engineEntry("C:\\x\\main.js", "C:\\node.exe", { [TOOLS_ENV]: "full" });
    expect(planConfig({ mcpServers: { [SERVER_NAME]: chosen } }, full).updated.mcpServers?.[SERVER_NAME]).toEqual(full);
    expect(planConfig({}, entry).updated.mcpServers?.[SERVER_NAME]).toEqual(entry);
  });

  it("takes groups in --tools, with commas between", () => {
    expect(["edit,library", "culling"].map(isToolProfile)).toEqual([true, true]);
    expect(["edit, library", "edit,", "", undefined].map(isToolProfile)).toEqual([false, false, false, false]);
  });

  it("refuses an unknown --tools value", () => {
    const out = runSetup(["--tools", "small"], { mainJs: "C:\\x\\main.js", execPath: "C:\\node.exe", version: "0" });
    expect(out.exitCode).toBe(1);
    expect(out.err[0]).toMatch(/--tools needs one of full, edit/);
  });

  it("offers the profile in the .mcpb manifest, which lists every tool", () => {
    const manifest = buildManifest(ENGINE_VERSION, TOOL_DEFS);
    expect(manifest.tools).toHaveLength(TOOL_DEFS.length);
    expect(manifest.server.mcp_config.env).toEqual({ [PROFILE_ENV]: "${user_config.tool_profile}" });
    expect(manifest.user_config["tool_profile"]).toMatchObject({ type: "string", default: "full", required: false });
  });
});
