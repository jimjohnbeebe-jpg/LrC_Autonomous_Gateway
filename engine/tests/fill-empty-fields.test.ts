// GitHub issue #404, first slice: protection_mode fill_empty_fields of lr_set_rating, lr_set_flag and lr_set_color_label,
// its passed-over photos in lr_get_write_status, and the steps of `npm run audit:check -- --marks`, against a fake plugin. The
// Lua side is plugin\spec\Marks_spec.lua; the Lightroom run is docs\reports\phase11\MARKS-404.md.

import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { drawMarkPhotos, runMarksSteps, type MarksCheck } from "../src/devtools/marks-steps.js";
import { IntentLibrary } from "../src/intents/index.js";
import { WriteJournal } from "../src/log/index.js";
import { TOOL_DEFS, Tools, toToolError } from "../src/mcp/index.js";
import { shootPromptText } from "../src/mcp/prompts-shoot.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

type Json = Record<string, unknown>;
type Field = "rating" | "flag" | "label";
const EMPTY = { rating: 0, flag: 0, label: "none" } as const;
const FILL = { protection_mode: "fill_empty_fields" };
let tools: Tools;
let held: Map<string, Record<Field, unknown>>;
let remembered: Map<string, Json>;

beforeEach(() => {
  held = new Map(["A", "B", "C"].map((uuid) => [uuid, { ...EMPTY }]));
  remembered = new Map();
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined), journal: new WriteJournal(path.join(tmp, "writes.jsonl")) });
  const write = (p: Json, field: Field, value: unknown, fill: boolean) => {
    const uuid = p["photo_uuid"] as string;
    const photo = held.get(uuid)!;
    const before = photo[field];
    const passed = fill && before !== EMPTY[field] && before !== value;
    if (!passed) photo[field] = value;
    return { ok: true as const, payload: { uuid, filename: `${uuid}.NEF`, before, after: photo[field], ...(passed ? { status: "already_marked" } : {}) } };
  };
  plugin.handlers.set("set_rating", (p) => write(p, "rating", p["rating"], false));
  plugin.handlers.set("set_flag", (p) => write(p, "flag", p["flag"], false));
  plugin.handlers.set("set_color_label", (p) => write(p, "label", p["label"], false));
  plugin.handlers.set("fill_mark", (p) => write(p, p["field"] as Field, p["value"], true));
  plugin.handlers.set("get_metadata", (p) => ({ ok: true as const, payload: { uuid: p["photo_uuid"], filename: "x", ...held.get(p["photo_uuid"] as string) } }));
  plugin.handlers.set("write_status", (p) => ({ ok: true as const, payload: { commands: (p["ids"] as string[]).flatMap((id) => (remembered.has(id) ? [{ id, name: "fill_mark", ...remembered.get(id) }] : [])) } }));
});

async function call(name: string, args: Json = {}): Promise<Json> {
  const def = TOOL_DEFS.find((d) => d.name === name)!;
  return (await def.run(tools, def.schema.parse(args) as Json)).json;
}
const latest = async (): Promise<Json> => call("lr_get_write_status", { operation_id: ((await call("lr_get_write_status"))["operations"] as Json[])[0]?.["operation_id"] });
const sent = (): string[] => plugin.received.map((r) => r.name).filter((n) => n.startsWith("set_") || n === "fill_mark");

describe("fill_empty_fields", () => {
  it.each([
    ["lr_set_rating", "rating", 4, 4, 2, 2],
    ["lr_set_flag", "flag", -1, "reject", "pick", 1],
    ["lr_set_color_label", "label", "white", "white", "red", "red"],
  ] as const)("%s writes only where there is no mark, and names the photos passed over", async (tool, field, mine, shown, value, wire) => {
    held.get("A")![field] = mine;
    const j = await call(tool, { uuids: ["A", "B"], [field]: value, ...FILL });
    expect(j).toMatchObject({ ...FILL, changed: 1, failed: [], photos: [{ uuid: "B", before: field === "flag" ? "none" : EMPTY[field], after: value, changed: true }], passed_over: [{ uuid: "A", filename: "A.NEF", current: shown }] });
    expect([held.get("A")![field], held.get("B")![field]]).toEqual([mine, wire]);
    expect(plugin.received.filter((r) => r.name === "fill_mark").map((r) => r.payload)).toEqual(["A", "B"].map((photo_uuid) => ({ photo_uuid, field, value: wire })));
    expect(await latest()).toMatchObject({ state: "finished", done: ["B"], passed_over: ["A"], failed: [], check: [], args: FILL });
  });

  it("overwrites by default and with overwrite, by the old commands", async () => {
    held.get("A")!.rating = 4;
    for (const args of [{ rating: 2 }, { rating: 3, protection_mode: "overwrite" }]) {
      const j = await call("lr_set_rating", { uuids: ["A"], ...args });
      expect(Object.keys(j)).toEqual(["operation_id", "rating", "undo", "changed", "photos", "failed"]);
      expect(held.get("A")!.rating).toBe(args.rating);
    }
    expect(sent()).toEqual(["set_rating", "set_rating"]);
  });

  it.each([["lr_set_rating", { rating: 2 }], ["lr_set_flag", { flag: "pick" }], ["lr_set_color_label", { label: "red" }]])("%s is refused by an older plugin, and nothing is overwritten", async (tool, args) => {
    plugin.handlers.delete("fill_mark");
    const j = await call(tool, { uuids: ["A"], ...args, ...FILL });
    expect(j).toMatchObject({ changed: 0, photos: [], failed: [{ uuid: "A", code: "FEATURE_UNAVAILABLE" }] });
    expect(sent()).toEqual(["fill_mark"]);
    expect(held.get("A")).toEqual(EMPTY);
  });

  it("names the photos passed over when the call stops, and settles a lost answer by what the plugin remembers", async () => {
    held.get("A")!.rating = 5;
    const real = plugin.handlers.get("fill_mark")!;
    let id = "";
    plugin.handlers.set("fill_mark", (p, cmd) => (p["photo_uuid"] === "B" ? ((id = cmd), "silent") : real(p, cmd)));
    const running = call("lr_set_rating", { uuids: ["A", "B", "C"], rating: 2, ...FILL }).catch((err: unknown) => toToolError(err));
    await expect.poll(() => id).not.toBe("");
    plugin.dropEventClient();
    expect(await running).toMatchObject({ code: "BRIDGE_DISCONNECTED", details: { maybe_written: "B", passed_over: [{ uuid: "A", current: 5 }], not_sent: ["C"] } });
    await client.waitConnected(5000);
    expect(await latest()).toMatchObject({ passed_over: ["A"], check: [{ uuid: "B" }], not_started: ["C"] });
    remembered.set(id, { state: "answered", status: "already_marked" });
    expect(await latest()).toMatchObject({ passed_over: ["A", "B"], failed: [], check: [], not_started: ["C"] });
  });

  it("is what the cull prompt asks for, and not for putting back", () => {
    const text = shootPromptText("lrc-avg-cull", undefined)!;
    expect(text).toMatch(/6\. lr_set_flag per flag value with protection_mode fill_empty_fields/);
    expect(text).toMatch(/take the flags back with lr_undo_marks/);
  });
});

describe("audit:check -- --marks", () => {
  const steps = async (): Promise<MarksCheck["steps"]> => {
    held.get("C")!.label = "white";
    const c: MarksCheck = {
      tools, say: () => undefined, steps: [], photos: { marked: "A", fresh: "B", custom: "C" },
      race: async (photo_uuid) => { await Promise.all([client.request("fill_mark", { photo_uuid, field: "rating", value: 2 }), client.request("set_rating", { photo_uuid, rating: 5 })]); },
    };
    await runMarksSteps(c);
    return c.steps;
  };

  it("passes with a plugin that keeps the marks", async () => {
    expect((await steps()).filter((s) => !s.ok)).toEqual([]);
  });

  it("fails with a plugin that overwrites them", async () => {
    plugin.handlers.set("fill_mark", (p, id) => plugin.handlers.get(({ rating: "set_rating", flag: "set_flag", label: "set_color_label" } as const)[p["field"] as Field])!({ ...p, [p["field"] as Field]: p["value"] }, id));
    expect((await steps()).map((s) => s.ok).slice(0, 4)).toEqual([false, false, false, false]);
  });

  it("draws a photo that carries the custom label", async () => {
    await drawMarkPhotos(tmp, "AVG-");
    expect(readFileSync(path.join(tmp, "AVG-custom.JPG")).includes('xmp:Label="AVG custom label"')).toBe(true);
    expect(readFileSync(path.join(tmp, "AVG-fresh.JPG")).includes("xmp:Label")).toBe(false);
  });
});
