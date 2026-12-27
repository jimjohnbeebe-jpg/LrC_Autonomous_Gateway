// GitHub issue #309 group 1: the rights fields, lr_list_presets kind "metadata", lr_apply_metadata_preset and
// lr_set_keyword_synonyms, through the Tools class; the plugin's commands are stand-ins set here (Lightroom was not
// run: what it does with them is [unverified]).

import { describe, expect, it } from "vitest";
import { METADATA_DEFS } from "../src/mcp/defs-metadata.js";
import { ORGANIZE_DEFS } from "../src/mcp/defs-organize.js";
import { PRESET_DEFS } from "../src/mcp/defs-presets.js";
import { toToolError, type ToolError } from "../src/mcp/index.js";
import { setKeywordSynonyms } from "../src/mcp/tools-keywords.js";
import { applyMetadataPreset } from "../src/mcp/tools-metadata-presets.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const ok = (payload: unknown) => ({ ok: true as const, payload });
const fails = async (p: Promise<ToolOutput>): Promise<ToolError> => {
  try {
    await p;
  } catch (err) {
    return toToolError(err);
  }
  throw new Error("expected the call to fail");
};
const schema = (name: string) => [...METADATA_DEFS, ...ORGANIZE_DEFS, ...PRESET_DEFS].find((d) => d.name === name)!.schema;
const presets = (...list: Array<[string, string]>) => plugin.handlers.set("list_metadata_presets", () => ok({ presets: list.map(([name, id]) => ({ name, id })) }));

describe("rights fields", () => {
  it("lr_set_iptc sends them by SDK key, and a plugin that ignores them is not taken", async () => {
    plugin.handlers.set("set_iptc", (p) => ok({ uuid: p["photo_uuid"], before: { title: "" }, after: { title: "T" } }));
    const out = await tools.setIptc({ uuids: ["SIM-UUID"], title: "T", rights_usage_terms: "ask", copyright_info_url: "https://x.test", creator_website: "https://y.test" });
    expect(sent("set_iptc")[0]).toMatchObject({ rightsUsageTerms: "ask", copyrightInfoUrl: "https://x.test", creatorUrl: "https://y.test" });
    expect(out.json["failed"]).toMatchObject([{ code: "IPTC_NOT_TAKEN", message: expect.stringContaining("rights_usage_terms (not read)") }]);
  });
});

describe("metadata presets", () => {
  it("lr_list_presets kind metadata filters and pages; folder and scope are refused", async () => {
    presets(["Basic", "A"], ["My rights", "B"], ["Rights 2", "C"]);
    const out = await tools.listPresets({ kind: "metadata", query: "rights", limit: 1 });
    expect(out.json).toMatchObject({ kind: "metadata", total: 2, presets: [{ name: "My rights", id: "B", unreadable: expect.any(String) }], next_offset: 1 });
    expect(schema("lr_list_presets").safeParse({ kind: "metadata", folder: "x" }).success).toBe(false);
    expect(schema("lr_list_presets").safeParse({ kind: "metadata", scope: "plugin" }).success).toBe(false);
  });

  it("applies only a listed preset, reports what changed by tool name, and says when nothing did", async () => {
    presets(["Rights", "P1"]);
    plugin.handlers.set("apply_metadata_preset", (p) =>
      ok({
        uuid: p["photo_uuid"],
        changes: p["photo_uuid"] === "SIM-UUID" ? [{ field: "rightsUsageTerms", before: "", after: "ask" }, { field: "keywords", before: [], after: ["Birds"] }] : [],
      }),
    );
    const out = await tools.call(applyMetadataPreset, { uuids: ["SIM-UUID", "SIM-LIB-2"], confirm: true, preset_name: "rights" });
    expect(sent("apply_metadata_preset")).toEqual([{ photo_uuid: "SIM-UUID", preset_id: "P1" }, { photo_uuid: "SIM-LIB-2", preset_id: "P1" }]);
    expect(out.json).toMatchObject({
      changed: 1,
      photos: [{ uuid: "SIM-UUID", before: { rights_usage_terms: "", keywords: [] }, after: { rights_usage_terms: "ask", keywords: ["Birds"] } }],
      failed: [{ uuid: "SIM-LIB-2", code: "NOTHING_CHANGED", message: expect.stringContaining("Nothing readable changed") }],
    });
  });

  it("asks for confirm: true before anything is sent", async () => {
    expect((await fails(tools.call(applyMetadataPreset, { uuids: ["SIM-UUID"], confirm: false, preset_id: "P1" }))).code).toBe("CONFIRM_REQUIRED");
    expect(sent("list_metadata_presets")).toEqual([]);
  });

  it("refuses an unlisted id and an ambiguous name, sending nothing to apply", async () => {
    presets(["Rights", "P1"], ["RIGHTS", "P2"]);
    expect((await fails(tools.call(applyMetadataPreset, { uuids: ["SIM-UUID"], confirm: true, preset_id: "C:\\x.lrtemplate" }))).code).toBe("PRESET_NOT_FOUND");
    const e = await fails(tools.call(applyMetadataPreset, { uuids: ["SIM-UUID"], confirm: true, preset_name: "rights" }));
    expect(e.code).toBe("AMBIGUOUS_PRESET");
    expect((e.details as { candidates: unknown[] }).candidates).toHaveLength(2);
    expect(sent("apply_metadata_preset")).toEqual([]);
    expect(schema("lr_apply_metadata_preset").safeParse({ uuids: ["a"] }).success).toBe(false);
  });
});

describe("lr_set_keyword_synonyms", () => {
  const stub = (held: string[], after?: string[]) => {
    plugin.handlers.set("keyword_synonyms", () => ok({ path: "Birds|Heron", synonyms: held }));
    plugin.handlers.set("set_keyword_synonyms", (p) => ok({ path: "Birds|Heron", before: held, after: after ?? p["synonyms"] }));
  };

  it("adds and removes case aside, sends the list read as expect, and gives an undo", async () => {
    stub(["Ardea", "Grey heron"]);
    const out = await tools.call(setKeywordSynonyms, { path: "Birds | Heron", add: ["ARDEA", "Reiher"], remove: ["grey HERON"] });
    expect(sent("set_keyword_synonyms")).toEqual([{ path: "Birds|Heron", expect: ["Ardea", "Grey heron"], synonyms: ["Ardea", "Reiher"] }]);
    expect(out.json).toMatchObject({ changed: true, before: ["Ardea", "Grey heron"], after: ["Ardea", "Reiher"], undo: expect.stringContaining('["Ardea","Grey heron"]') });
  });

  it("fails when Lightroom reads back another list", async () => {
    stub(["Ardea"], ["Ardea"]);
    expect((await fails(tools.call(setKeywordSynonyms, { path: "Heron", synonyms: [] }))).code).toBe("SYNONYMS_NOT_TAKEN");
  });

  it("takes synonyms or add/remove, not both, and not one name in both", () => {
    const s = schema("lr_set_keyword_synonyms");
    expect(s.safeParse({ path: "a", synonyms: [] }).success).toBe(true);
    expect(s.safeParse({ path: "a" }).success).toBe(false);
    expect(s.safeParse({ path: "a", synonyms: [], add: ["b"] }).success).toBe(false);
    expect(s.safeParse({ path: "a", add: ["B"], remove: ["b"] }).success).toBe(false);
    // the undo's whole list may hold what add would refuse
    expect(s.safeParse({ path: "a", synonyms: ["x".repeat(120), "A", "a"] }).success).toBe(true);
    expect(s.safeParse({ path: "a", add: ["x".repeat(120)] }).success).toBe(false);
  });
});
