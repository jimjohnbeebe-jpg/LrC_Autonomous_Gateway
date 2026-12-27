// GitHub issue #330: what a metadata preset sets, read from its file; the dry run; and lr_create_metadata_preset. The
// "AVG check" file is the one Lightroom 16.1 wrote [handle: docs\reports\phase11\BRACKETS-PRESETS.md "Files read before the run"].

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { metadataPresetText, readMetadataPresets } from "../src/library/index.js";
import { parseTemplate } from "../src/library/lrtemplate.js";
import { METADATA_DEFS } from "../src/mcp/defs-metadata.js";
import { toToolError, type ToolError } from "../src/mcp/index.js";
import { applyMetadataPreset, createMetadataPreset, type CreateMetadataPresetArgs } from "../src/mcp/tools-metadata-presets.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const AVG_CHECK = `s = {
	id = "1083B45B-0F90-4D7C-B6DF-5038EE6410D7",
	internalName = "AVG check",
	title = "AVG check",
	type = "Metadata",
	value = {
		["com.adobe.copyright"] = "AVG check",
		["com.adobe.copyrightInfoURL"] = "",
		["com.adobe.copyrightState"] = "",
		["com.adobe.rightsUsageTerms"] = "",
		uuid = "562331EF-1EEB-467D-8B8D-B8CFC5D980DA",
	},
	version = 0,
}
`;
const ID = "562331EF-1EEB-467D-8B8D-B8CFC5D980DA";
const ok = (payload: unknown) => ({ ok: true as const, payload });
const fails = async (p: Promise<ToolOutput>): Promise<ToolError> => p.then(() => { throw new Error("expected the call to fail"); }, toToolError);
let appData: string;
let dir: string;
let listed: Array<{ name: string; id: string }>;
const put = (file: string, text: string) => fs.writeFileSync(path.join(dir, file), text);
const create = (args: CreateMetadataPresetArgs) => tools.call(createMetadataPreset, args);

beforeEach(() => {
  appData = fs.mkdtempSync(path.join(os.tmpdir(), "avg-meta-"));
  vi.stubEnv("APPDATA", appData);
  dir = path.join(appData, "Adobe", "Lightroom", "Metadata Presets");
  fs.mkdirSync(dir, { recursive: true });
  put("AVG check.lrtemplate", AVG_CHECK);
  listed = [{ name: "AVG check", id: ID }];
  plugin.handlers.set("list_metadata_presets", () => ok({ presets: listed }));
  plugin.handlers.set("create_metadata_preset", (p) => {
    const file = path.join(p["dir"] as string, p["file"] as string);
    fs.writeFileSync(file, p["text"] as string, { flag: "wx" });
    return ok({ path: file, presets: listed });
  });
  plugin.handlers.set("get_metadata", (p) => ok({ uuid: p["photo_uuid"], filename: "a.NEF", title: "", creator: "Ann", city: "Oslo", copyright: p["photo_uuid"] === "SIM-UUID" ? "old" : "AVG check", rightsUsageTerms: p["photo_uuid"] === "SIM-UUID" ? "ask" : "", copyrightInfoUrl: "" }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(appData, { recursive: true, force: true });
});

describe("lr_list_presets kind metadata", () => {
  it("shows what a preset sets: by tool name, empty ones as empty, Lightroom's own names apart, and nothing else", async () => {
    expect((await tools.listPresets({ kind: "metadata" })).json["presets"]).toEqual([
      { name: "AVG check", id: ID, fields: { copyright: "AVG check", copyright_info_url: "", rights_usage_terms: "" }, other_fields: { "com.adobe.copyrightState": "" } },
    ]);
  });

  it("says why a preset's fields are not known, and never takes them from a file that only has its name", async () => {
    put("Broken.lrtemplate", "s = { title = os.time() }");
    put("Other.lrtemplate", AVG_CHECK.replaceAll("AVG check", "Other").replace(ID, "ANOTHER-ID"));
    put("Twice.lrtemplate", AVG_CHECK);
    put("Odd.lrtemplate", 's = { title = "Odd", value = "x" }');
    listed = [["Broken", "B"], ["Other", "O"], ["AVG check", ID], ["Odd", "X"]].map(([name, id]) => ({ name: name!, id: id! }));
    const rows = (await tools.listPresets({ kind: "metadata" })).json["presets"] as Array<Record<string, unknown>>;
    expect(rows.map((r) => r["unreadable"])).toEqual([
      expect.stringContaining("could not be read as a preset"), expect.stringContaining("No preset file with this preset's id"), expect.stringContaining("2 files have this preset's id"), expect.stringContaining("no metadata fields"),
    ]);
    expect(rows.some((r) => "fields" in r)).toBe(false);
  });

  it("finds a preset the listing names by its path", async () => {
    listed = [{ name: "AVG check", id: path.join(dir, "AVG check.lrtemplate") }];
    expect((await tools.listPresets({ kind: "metadata" })).json["presets"]).toMatchObject([{ fields: { copyright: "AVG check" } }]);
  });
});

describe("lr_apply_metadata_preset with dry_run", () => {
  it("shows each photo's current and new values and writes nothing", async () => {
    const out = await tools.call(applyMetadataPreset, { uuids: ["SIM-UUID", "SIM-LIB-2"], preset_name: "AVG check", dry_run: true });
    expect(out.json).toMatchObject({ dry_run: true, would_change: null, other_fields: { "com.adobe.copyrightState": "" }, failed: [] });
    expect(out.json["photos"]).toEqual([
      { uuid: "SIM-UUID", filename: "a.NEF", changes: { copyright: { current: "old", new: "AVG check" }, rights_usage_terms: { current: "ask", new: "" } }, unchanged: ["copyright_info_url"] },
      { uuid: "SIM-LIB-2", filename: "a.NEF", changes: {}, unchanged: ["copyright", "rights_usage_terms", "copyright_info_url"] },
    ]);
    expect(sent("apply_metadata_preset")).toEqual([]);
  });

  it("counts the photos when every field was compared, or every photo is known to change", async () => {
    const count = async (uuids: string[]) => (await tools.call(applyMetadataPreset, { uuids, preset_id: ID, dry_run: true })).json["would_change"];
    expect(await count(["SIM-UUID"])).toBe(1);
    put("AVG check.lrtemplate", AVG_CHECK.replace(/.*copyrightState.*\n/, ""));
    expect(await count(["SIM-UUID", "SIM-LIB-2"])).toBe(1);
  });

  it("refuses a preset it cannot read", async () => {
    put("AVG check.lrtemplate", "not a preset");
    expect((await fails(tools.call(applyMetadataPreset, { uuids: ["SIM-UUID"], preset_id: ID, dry_run: true }))).code).toBe("PRESET_UNREADABLE");
    expect(sent("apply_metadata_preset")).toEqual([]);
  });
});

describe("lr_create_metadata_preset", () => {
  it("shows the fields first, then writes a file that reads back as exactly those", async () => {
    const args = { name: "Jürgens Rechte", fields: { copyright: '© 2026 "J\\K"\nzwei', city: "Köln" } };
    expect((await create(args)).json).toMatchObject({ ...args, written: false, next: expect.stringContaining("confirm: true") });
    expect(sent("create_metadata_preset")).toEqual([]);
    const { json } = await create({ ...args, confirm: true });
    expect(json).toMatchObject({ written: true, restart_needed: true, next: expect.stringContaining("restart Lightroom") });
    const file = path.basename(json["file"] as string);
    expect(file).toBe(`${json["id"] as string}.lrtemplate`); // ASCII, whatever the name
    listed.push({ name: args.name, id: json["id"] as string });
    expect((await tools.listPresets({ kind: "metadata", query: "rechte" })).json["presets"]).toEqual([{ name: args.name, id: json["id"], fields: args.fields }]);
  });

  it("says no restart is needed when Lightroom lists it at once", async () => {
    plugin.handlers.set("create_metadata_preset", (p) => ok({ path: "x", presets: [{ name: "New", id: /\tuuid = "([^"]+)"/.exec(p["text"] as string)![1] }] }));
    expect((await create({ name: "New", fields: { title: "T" }, confirm: true })).json).toMatchObject({ restart_needed: false });
  });

  it("copies the chosen fields of a photo and names the empty ones it left out", async () => {
    const { json } = await create({ name: "From photo", from_photo: "SIM-UUID", copy_fields: ["creator", "title", "city"], confirm: true });
    expect(json).toMatchObject({ fields: { creator: "Ann", city: "Oslo" }, left_out: ["title"] });
    const { files } = await readMetadataPresets([{ scope: "user", dir }]);
    expect(files.find((f) => f.names.includes("From photo"))?.content).toEqual({ fields: { creator: "Ann", city: "Oslo" } });
    expect((await fails(create({ name: "None", from_photo: "SIM-UUID", copy_fields: ["title"] }))).code).toBe("EMPTY_PRESET");
  });

  it("does not call a field empty that Lightroom did not give", async () => {
    const err = await fails(create({ name: "Unread", from_photo: "SIM-UUID", copy_fields: ["creator", "headline"], confirm: true }));
    expect(err).toMatchObject({ code: "FIELD_NOT_READ", details: { fields: ["headline"] } });
    expect(sent("create_metadata_preset")).toEqual([]);
  });

  it("refuses a preset larger than it could read back, before the user is asked", async () => {
    expect((await fails(create({ name: "Long", fields: { caption: "é".repeat(140_000) } }))).code).toBe("PRESET_TOO_LARGE");
    expect((await create({ name: "Fits", fields: { caption: "x".repeat(200_000) } })).json).toMatchObject({ written: false });
  });

  it("refuses a name in use, listed or only on disk, and changes no file", async () => {
    put("waiting.lrtemplate", AVG_CHECK.replaceAll("AVG check", "Waiting").replace(ID, "W"));
    for (const name of ["avg CHECK", "waiting"]) expect((await fails(create({ name, fields: { title: "T" }, confirm: true }))).code).toBe("PRESET_EXISTS");
    expect((await fails(create({ name: "a/b", fields: { title: "T" }, confirm: true }))).code).toBe("INVALID_PRESET_NAME");
    expect(sent("create_metadata_preset")).toEqual([]);
    expect(fs.readdirSync(dir).sort()).toEqual(["AVG check.lrtemplate", "waiting.lrtemplate"]);
    expect(fs.readFileSync(path.join(dir, "AVG check.lrtemplate"), "utf8")).toBe(AVG_CHECK);
  });

  it("takes fields or a photo with fields to copy, never an empty text or an unknown field", () => {
    const takes = (args: unknown) => METADATA_DEFS.find((d) => d.name === "lr_create_metadata_preset")!.schema.safeParse(args).success;
    expect([{ name: "N", fields: { title: "T" } }, { name: "N", from_photo: "U", copy_fields: ["title"] }].map(takes)).toEqual([true, true]);
    expect([{ name: "N" }, { name: "N", fields: {} }, { name: "N", fields: { title: "" } }, { name: "N", fields: { rating: "5" } }, { name: "N", from_photo: "U" }, { name: "N", fields: { title: "T" }, copy_fields: ["title"] }].some(takes)).toBe(false);
  });

  it("writes the form Lightroom writes", () => {
    const own = parseTemplate(Buffer.from(AVG_CHECK));
    const ours = parseTemplate(Buffer.from(metadataPresetText("AVG check", { copyright: "AVG check" }).text));
    expect([...ours.keys()]).toEqual([...own.keys()]);
    expect(["title", "internalName", "type", "version"].map((k) => ours.get(k))).toEqual(["title", "internalName", "type", "version"].map((k) => own.get(k)));
  });
});
