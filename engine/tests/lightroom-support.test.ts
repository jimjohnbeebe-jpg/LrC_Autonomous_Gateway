// Issue #394: what a Lightroom Classic is too old for is refused before anything is sent to it and, for whole tools, left
// out of tools/list (src\mcp\lightroom-support.ts), over the MCP server against the simulated Lightroom. No Lightroom
// older than 15.5.1 was ever tried; 13.x to 15.0 are simulated only [unverified].

import { writeFileSync } from "node:fs";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { readStatusLrcVersion } from "../src/bridge/index.js";
import { IntentLibrary } from "../src/intents/index.js";
import { TOOL_DEFS, Tools, createServer } from "../src/mcp/index.js";
import { LRC_FEATURES, featureReport, hiddenTools } from "../src/mcp/lightroom-support.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let mcp: Client | undefined;
afterEach(() => mcp?.close());

/** The server and a connected MCP client; `last`: the version in the status file. */
async function serve(last?: string): Promise<{ list: () => Promise<string[]>; call: (name: string, args: object) => Promise<Record<string, any>>; changes: () => number; connects: () => number }> {
  let [changes, connects] = [0, 0];
  const tools = new Tools({
    client, map, engineVersion: "test", sessionLogDir: logDir,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    lastLightroom: () => last,
    ensureBridge: async () => {
      connects++;
      client.start();
      await client.waitConnected(2000);
    },
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(tools).connect(serverSide);
  const c = new Client({ name: "test", version: "0" });
  c.setNotificationHandler("notifications/tools/list_changed", () => void changes++);
  await c.connect(clientSide);
  mcp = c;
  return {
    list: async () => (await c.listTools()).tools.map((t) => t.name),
    call: async (name, args) => JSON.parse(((await c.callTool({ name, arguments: { ...args } })).content as Array<{ text: string }>).at(-1)?.text ?? ""),
    changes: () => changes,
    connects: () => connects,
  };
}

async function lightroom(version: string): Promise<void> {
  client.stop();
  lr.lrcVersion = version;
  plugin.received.length = 0;
  client.start();
  await client.waitConnected(2000);
}
/** What Lightroom was sent, but for the handshake and its heartbeat. */
const commands = (): string[] => plugin.received.map((r) => r.name).filter((n) => n !== "hello" && n !== "ping");

const WHOLE_BOX = { x: 0, y: 0, w: 1, h: 1 };
const PASS = { rationale: "test" };
const LINEAR = { ...PASS, kind: "linear", geometry: { zero: { x: 0.5, y: 0.6 }, full: { x: 0.5, y: 0.1 } }, grading: { balance: 10 } };
/** One call for each tool or argument of the table: [tool, arguments, the version it needs]. */
const GATED: Array<[string, object, string]> = [
  ["lr_set_iptc", { uuids: ["A"], alt_text: "x" }, "13.2"],
  ["lr_edit_mask", { ...PASS, mask_id: "M", point_colors: { action: "clear" } }, "13.2"],
  ["lr_edit_point_colors", { uuids: ["A"], action: "clear" }, "13.2"],
  ["lr_match_color", { reference: { uuid: "A", box: WHOLE_BOX }, photos: [{ uuid: "B", box: WHOLE_BOX }] }, "13.2"],
  ["lr_set_lens_blur", { uuids: ["A"], amount: 30 }, "13.3"],
  ["lr_update_ai_settings", { uuids: ["A"] }, "13.3"],
  ["lr_create_mask_batch", { uuids: ["A"], kind: "sky", sliders: { "local.exposure": -1 } }, "13.3"],
  ["lr_delete_empty_masks", { uuids: ["A"] }, "14.0"],
  ["lr_spots", { uuid: "A", action: "list" }, "14.1"],
  ["lr_spot_variations", { uuid: "A", index: 1, id: "S" }, "14.1"],
  ["lr_remove_photos", { uuids: ["A"], confirm: true }, "14.3"],
  ["lr_compare_edits", { uuid: "A", variants: [{ label: "x", settings: { exposure: 1 } }] }, "14.3"],
  ["lr_inspect_mask", { uuid: "A" }, "14.3"],
  ["lr_apply_denoise", { uuids: ["A"], amount: 50 }, "14.5"],
  ["lr_set_reflection_removal", { uuids: ["A"], active: true }, "14.5"],
  ["lr_remove_people", { uuid: "A", confirm: true, protect: [] }, "14.5"],
  ["lr_set_enhance", { uuids: ["A"], option: "raw_details", active: true }, "15.3"],
  ["lr_create_mask", LINEAR, "16.0"],
  ["lr_edit_mask", { ...PASS, mask_id: "M", grading: { balance: 10 } }, "16.0"],
  ["lr_add_to_collection", { uuids: ["A"], quick_collection: true }, "16.1"],
  ["lr_set_library_filter", { show_filter_bar: true }, "16.1"],
];
const older = (a: string, b: string): boolean => a.localeCompare(b, "en", { numeric: true }) < 0;

describe("a call for something Lightroom is too old for", () => {
  it("covers every refusal of the table", () => {
    const covered = GATED.flatMap(([tool, args]) => Object.keys(args).concat("true").map((a) => `${tool} ${a}`));
    const table = LRC_FEATURES.flatMap((f) => Object.entries(f.tools).flatMap(([tool, use]) => (use === true ? [`${tool} true`] : use.map((a) => `${tool} ${a}`))));
    expect(table.filter((t) => !covered.includes(t))).toEqual(["lr_set_iptc extended_description"]);
  });

  it.each(["13.1", "14.2", "15.0", "15.6"])("on %s is refused, saying the version it needs, and Lightroom gets no command", async (version) => {
    await lightroom(version);
    const { call } = await serve();
    for (const [tool, args, needs] of GATED.filter((g) => older(version, g[2]))) {
      const { error } = await call(tool, args);
      expect(error, tool).toMatchObject({ code: "FEATURE_UNAVAILABLE", recoverable: true, details: { needs, lrc_version: version } });
      expect(error.message).toContain(`${tool} needs Lightroom Classic ${needs} or later. Nothing was sent to Lightroom and nothing was changed.`);
    }
    expect(commands()).toEqual([]);
  });

  it.each([["16.1", "13.0"], ["an unreadable version", "0"]])("on %s none is refused here", async (version) => {
    await lightroom(version);
    const { call } = await serve();
    for (const [tool, args] of GATED) expect(JSON.stringify(await call(tool, args)), tool).not.toMatch(/Nothing was sent to Lightroom/);
    expect(commands()).not.toEqual([]);
  });

  it("names the argument, and the tool's other uses go on", async () => {
    await lightroom("15.6");
    const { call } = await serve();
    expect((await call("lr_create_mask", LINEAR)).error.message).toMatch(/^Color grading in a mask is not available with Lightroom 15\.6 .*`grading` of lr_create_mask needs Lightroom Classic 16\.0/);
    expect((await call("lr_create_mask", { ...LINEAR, grading: undefined })).error?.code).toBe("SESSION_NOT_ACTIVE");
  });

  it("follows a reconnect from 15.6 to 16.1", async () => {
    await lightroom("15.6");
    const { call } = await serve();
    expect((await call("lr_create_mask", LINEAR)).error.code).toBe("FEATURE_UNAVAILABLE");
    await lightroom("16.1");
    expect((await call("lr_create_mask", LINEAR)).error.code).toBe("SESSION_NOT_ACTIVE");
  });

  it("connects for a gated call only", async () => {
    client.stop();
    lr.lrcVersion = "14.2";
    const { call, connects } = await serve();
    await call("lr_get_intent", { id: "test_plain" });
    expect(connects()).toBe(0);
    expect((await call("lr_remove_photos", { uuids: ["A"], confirm: true })).error.code).toBe("FEATURE_UNAVAILABLE");
  });
});

describe("tools/list", () => {
  const ALL = TOOL_DEFS.length;
  it.each([
    ["13.1", 15], ["13.2.1", 13], ["13.3", 10], ["14.0", 9], ["14.2", 7], ["14.3", 4], ["14.5", 1], ["15.0", 1], ["15.3", 0], ["15.6", 0], ["16.1", 0], ["garbage", 0], [undefined, 0],
  ])("on %s leaves out %i tools", (version, count) => expect(hiddenTools(version).size).toBe(count));

  it("comes from the status file before the bridge connects, and is told as changed when Lightroom proves newer", async () => {
    client.stop();
    const { list, changes } = await serve("14.2");
    const before = await list();
    expect(before).toHaveLength(ALL - 7);
    expect(before).not.toContain("lr_apply_denoise");
    await lightroom("16.1");
    await expect.poll(changes).toBe(1);
    expect(await list()).toHaveLength(ALL);
    await lightroom("16.1");
    expect(changes()).toBe(1);
  });

  it("says nothing when connecting changes nothing, or before a client asked", async () => {
    client.stop();
    const { list, changes } = await serve("15.6");
    await lightroom("14.2");
    expect(await list()).toHaveLength(ALL - 7);
    await lightroom("14.1");
    expect(await list()).toHaveLength(ALL - 7);
    expect(changes()).toBe(0);
  });

  it("lists every tool when no version is known", async () => {
    client.stop();
    const { list } = await serve();
    expect(await list()).toHaveLength(ALL);
  });
});

it("reads the version from the plugin's status file; a missing, torn or foreign one is no version", () => {
  const file = path.join(tmp, "bridge_status.json");
  expect(readStatusLrcVersion(file)).toBeUndefined();
  for (const [text, version] of [['{"running":true,"lrc_version":"16.1"}', "16.1"], ['{"running":true,"lrc_ver', undefined], ['{"lrc_version":16}', undefined], ["[]", undefined]] as const) {
    writeFileSync(file, text);
    expect(readStatusLrcVersion(file), text).toBe(version);
  }
});

it("reports each feature as available or not, with the version", () => {
  const off = (v?: string) => featureReport(v).filter((f) => !f.available).map((f) => f.feature);
  expect(off("16.1")).toEqual([]);
  expect(off(undefined)).toEqual([]);
  expect(off("15.6")).toEqual(["Color grading in a mask", "Glow in a mask", "Glow and Projection", "Copying AI masks to other photos", "Zooming to fit or fill", "The list of AI edits", "The Quick Collection", "Showing or hiding the filter bar"]);
  expect(featureReport("14.2").find((f) => f.feature === "AI Denoise")).toEqual({ feature: "AI Denoise", tools: "lr_apply_denoise", available: false, reason: "needs Lightroom Classic 14.5 or later; this is 14.2" });
});
