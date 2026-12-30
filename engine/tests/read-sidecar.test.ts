// lr_read_sidecar (GitHub issue #399): the strict XMP reader, the comparison with a getDevelopSettings() table, and the
// tool on files of this test, against the simulated Lightroom. The settings are those of a real NEF
// (fixtures\fresh-raw-nef.json); the .xmp files are built here, in the forms Lightroom's presets have.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { MAX_SIDECAR_BYTES } from "../src/library/index.js";
import { Tools } from "../src/mcp/index.js";
import { SIDECAR_DEFS } from "../src/mcp/defs-sidecar.js";
import { readSidecar, type ReadSidecarArgs } from "../src/mcp/tools-sidecar.js";
import { compareDevelop, compareMetadata, developInFile, metadataInFile, sidecarProps } from "../src/presets/index.js";
import { parseSidecar } from "../src/presets/sidecar-xml.js";
import { PreviewService } from "../src/preview/index.js";
import type { FakeReply } from "./helpers/fake-plugin.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

const ok = (payload: unknown): FakeReply => ({ ok: true, payload });
const NEF = (JSON.parse(readFileSync(path.join(import.meta.dirname, "fixtures", "fresh-raw-nef.json"), "utf8")) as { settings: Record<string, unknown> }).settings;
const LOOK = { UUID: "B952C231111CD8E0ECCF14B86BAA7077", Name: "Adobe Color" };
const catalog = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ ...NEF, Look: LOOK, ...over });

const curve = (key: string, pts: string[]): string => `<crs:${key}><rdf:Seq>${pts.map((p) => `<rdf:li>${p}</rdf:li>`).join("")}</rdf:Seq></crs:${key}>`;
const look = `<crs:Look><rdf:Description crs:Name="Adobe Color" crs:Amount="1" crs:UUID="${LOOK.UUID}"/></crs:Look>`;
const xmp = (attrs: string, inner = look, rdf = ""): string =>
  `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
  `<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" ${attrs}>${inner}</rdf:Description>${rdf}` +
  `</rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>`;
/** The file Lightroom would write for `sdk`: every plain key as an attribute, the curves as lists. */
const fileOf = (sdk: Record<string, unknown>, extra = ""): string => {
  const plain = Object.entries(sdk).filter(([, v]) => typeof v !== "object").map(([k, v]) => `crs:${k}="${typeof v === "boolean" ? (v ? "True" : "False") : typeof v === "number" && v > 0 ? `+${v}` : String(v)}"`);
  const curves = Object.entries(sdk).filter(([, v]) => Array.isArray(v) && typeof v[0] === "number").map(([k, v]) => curve(k, (v as number[]).flatMap((n, i, a) => (i % 2 === 0 ? [`${n}, ${a[i + 1]}`] : []))));
  return xmp(`${plain.join(" ")} ${extra}`, look + curves.join(""));
};
const compared = (text: string, sdk: Record<string, unknown>, acr = false) => compareDevelop(map, sidecarProps(text), sdk, acr);

describe("the strict XMP reader", () => {
  it("reads attributes, elements, single quotes, comments and numbered characters alike", () => {
    const p = sidecarProps(xmp(`crs:Exposure2012='+0.50' xmp:Label="R&#101;d"`, `<!-- a > b --><xmp:Rating>3</xmp:Rating><dc:title><rdf:Alt><rdf:li xml:lang="x-default">A &amp;#38; B</rdf:li></rdf:Alt></dc:title>`));
    expect(developInFile(map, p)).toMatchObject({ exposure: 0.5, masks: 0, cropped: false });
    expect(metadataInFile(p)).toEqual({ rating: 3, label: "Red", title: "A &#38; B", caption: null, headline: null, keywords: [] });
  });

  it("goes by the namespace, not the prefix", () => {
    const own = '<r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><r:Description xmlns:c="http://ns.adobe.com/camera-raw-settings/1.0/" xmlns:crs="http://example.com/other/" c:Contrast2012="+7" crs:Shadows2012="+50"/></r:RDF>';
    expect(developInFile(map, sidecarProps(own))).toMatchObject({ contrast: 7 });
    expect(developInFile(map, sidecarProps(own))).not.toHaveProperty("shadows");
  });

  it("takes a default namespace for elements, not for attributes", () => {
    const own = '<RDF xmlns="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" about="" crs:Contrast2012="7"><crs:ToneCurvePV2012><Seq><li>0, 0</li><li>255, 200</li></Seq></crs:ToneCurvePV2012></Description></RDF>';
    expect(developInFile(map, sidecarProps(own))).toMatchObject({ contrast: 7, "tone_curve.master": [0, 0, 255, 200] });
  });

  it("joins several descriptions", () => {
    const second = '<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Contrast2012="5"/>';
    expect(developInFile(map, sidecarProps(xmp('crs:Exposure2012="1.00"', "", second)))).toMatchObject({ exposure: 1, contrast: 5 });
  });

  it.each([
    ["a DOCTYPE", '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'],
    ["an attribute without quotes", "<x a=1/>"],
    ["a tag closed by another", "<x><y></x></y>"],
    ["an open tag", "<x><y>"],
    ["a closing tag alone", "</x>"],
    ["an open comment", "<!-- <x/>"],
    ["no tag at all", "settings"],
    ["levels without end", `${"<x>".repeat(100)}${"</x>".repeat(100)}`],
  ])("refuses %s", (_, text) => expect(() => parseSidecar(text)).toThrow(/^XMP: /));
});

describe("the comparison of Develop settings", () => {
  it("is the same for the file of the same settings", () => {
    const r = compared(fileOf(catalog()), catalog());
    expect(r).toMatchObject({ verdict: "same", differences: [], only_in_catalog: [] });
  });

  it("names each setting that differs, in the user's words, with both values", () => {
    const r = compared(fileOf(catalog({ Exposure2012: 0.5, Look: LOOK })), catalog({ Exposure2012: -0.25, ToneCurvePV2012: [0, 0, 128, 140, 255, 255] }));
    expect(r.verdict).toBe("different");
    expect(r.differences).toEqual([
      { setting: "exposure", label: "Exposure", in_file: 0.5, in_catalog: -0.25 },
      { setting: "tone_curve.master", label: expect.any(String) as string, in_file: [0, 0, 255, 255], in_catalog: [0, 0, 128, 140, 255, 255] },
    ]);
  });

  it("takes a number that rounds to the file's as the same", () => {
    expect(compared(fileOf(catalog()).replace(/crs:Exposure2012="0"/, 'crs:Exposure2012="+0.33"'), catalog({ Exposure2012: 0.3333333 })).verdict).toBe("same");
    expect(compared(fileOf(catalog()).replace(/crs:Exposure2012="0"/, 'crs:Exposure2012="+0.33"'), catalog({ Exposure2012: 0.34 })).verdict).toBe("different");
  });

  it("leaves the camera's white balance out when both are As Shot, and compares it when one is not", () => {
    const file = fileOf(catalog({ Temperature: 5150, Tint: 4 }));
    expect(compared(file, catalog({ Temperature: 5200, Tint: 4 })).verdict).toBe("same");
    const custom = compared(file, catalog({ WhiteBalance: "Custom", Temperature: 5200, Tint: 4 }));
    expect(custom.differences.map((d) => d.setting)).toEqual(["temperature", "WhiteBalance"]);
  });

  it("says what the file does not hold, but not a setting that does nothing", () => {
    const r = compared(xmp('crs:Exposure2012="0.00"'), catalog({ Contrast2012: 20 }));
    expect(r.verdict).toBe("same_where_both_have_it");
    expect(r.only_in_catalog).toContainEqual({ setting: "contrast", label: "Contrast", in_catalog: 20 });
    expect(r.only_in_catalog.map((o) => o.setting)).not.toContain("highlights");
  });

  it("names a setting only the file has, a known one with its value and others by name", () => {
    const { Glow: _g, ...older } = catalog();
    const text = fileOf(older, 'crs:Glow="40" crs:SomethingNew="12" crs:AlsoNew="0" crs:HasSettings="True"');
    const r = compared(text, older);
    expect(r.verdict).toBe("same_where_both_have_it");
    expect(r.only_in_file).toEqual([{ setting: "glow.amount", label: expect.any(String) as string, in_file: 40 }]);
    expect(r.not_compared).toEqual([{ setting: "other", reason: expect.stringMatching(/: SomethingNew$/) as string }]);
  });

  // Both seen in Lightroom 16.1 on an .xmp that was up to date (docs\reports\phase11\SIDECAR-399.md "Observed").
  it("takes Lightroom's placeholder for no Point Color as none, and a real swatch as a difference", () => {
    const pointColors = (entry: string): string => fileOf(catalog()).replace(look, `${look}<crs:PointColors><rdf:Seq><rdf:li>${entry}</rdf:li></rdf:Seq></crs:PointColors>`);
    const none = compared(pointColors(Array(19).fill("-1.000000").join(", ")), catalog({ PointColors: [] }));
    expect(none).toMatchObject({ verdict: "same", differences: [], not_compared: [] });
    const some = compared(pointColors(["0.500000", ...(Array(18).fill("-1.000000") as string[])].join(", ")), catalog({ PointColors: [] }));
    expect(some.differences).toEqual([{ setting: "PointColors", in_file: "1 entries", in_catalog: "none" }]);
  });

  it("goes by the curve, not by its name", () => {
    const pts = [0, 0, 64, 58, 192, 200, 255, 255];
    const file = fileOf(catalog({ ToneCurvePV2012: pts, ToneCurveName2012: "Custom" }));
    expect(compared(file, catalog({ ToneCurvePV2012: pts, ToneCurveName2012: "Linear" }))).toMatchObject({ verdict: "same", differences: [], not_compared: [] });
    expect(compared(file, catalog()).differences.map((d) => d.setting)).toEqual(["tone_curve.master"]);
  });

  it("takes Lightroom's 'no value' as absent", () => {
    const r = compared(fileOf(catalog({ WhiteBalance: "Custom", Temperature: 5150, Tint: 4 })), catalog({ Temperature: -999999, Tint: -999999 }));
    expect(r.differences.map((d) => d.setting)).toEqual(["WhiteBalance"]);
    expect(r.only_in_file.map((d) => d.setting).sort()).toEqual(["temperature", "tint"]);
  });

  it("sees one profile at two amounts, and says when it has only a name to go by", () => {
    expect(compared(fileOf(catalog()), catalog({ Look: { ...LOOK, Amount: 0.5 } })).differences).toEqual([{ setting: "profile_amount", label: "Profile Amount", in_file: 1, in_catalog: 0.5 }]);
    expect(compared(fileOf(catalog()), catalog({ Look: { Name: LOOK.Name, Amount: 1 } }))).toMatchObject({ verdict: "same", not_compared: [{ setting: "profile_look" }] });
  });

  it("tells a file with no Develop settings from one that differs", () => {
    expect(compared(xmp('xmp:Rating="4"', ""), catalog({ Contrast2012: 20 })).verdict).toBe("no_develop_settings_in_file");
  });

  it("compares the profile by its id, and masks by their number only, and says so", () => {
    const masks = "<crs:MaskGroupBasedCorrections><rdf:Seq><rdf:li><rdf:Description/></rdf:li></rdf:Seq></crs:MaskGroupBasedCorrections>";
    const file = fileOf(catalog()).replace(look, `${look}${masks}`);
    expect(compared(file, catalog({ Look: { UUID: "X", Name: "Adobe Vivid" } })).differences).toEqual([
      { setting: "profile_look", label: "Profile", in_file: "Adobe Color", in_catalog: "Adobe Vivid" },
      { setting: "masks", in_file: 1, in_catalog: 0 },
    ]);
    const one = compared(file, catalog({ MaskGroupBasedCorrections: [{ What: "Correction" }] }));
    expect(one).toMatchObject({ verdict: "same", not_compared: [{ setting: "masks" }] });
    expect(compared(file, catalog(), true)).toMatchObject({ differences: [], not_compared: [{ setting: "masks", reason: expect.stringContaining(".acr") as string }] });
  });

  it("never passes text it cannot read as a number over as equal", () => {
    const r = compared(xmp('crs:Contrast2012="lots" crs:Exposure2012="0"'), catalog());
    expect(r.not_compared).toContainEqual({ setting: "contrast", reason: 'the file says "lots", which is no number' });
  });
});

describe("the comparison of metadata", () => {
  const none = { rating: null, label: null, title: null, caption: null, headline: null, keywords: [] };
  it("finds nothing where both say nothing", () => expect(compareMetadata(none, { rating: 0, label: "none", title: "", keywords: [] }, "|")).toEqual({ differences: [], not_compared: [] }));
  it("gives only the keywords the other side lacks, a keyword's parents not counted", () => {
    const r = compareMetadata({ ...none, rating: 3, keywords: ["Bird", "animals", "dusk"] }, { rating: 4, keywords: ["Animals|bird", "lake"] }, "|");
    expect(r.differences).toEqual([{ field: "rating", in_file: 3, in_catalog: 4 }, { field: "keywords", in_file: ["dusk"], in_catalog: ["lake"] }]);
  });
  it("compares a label by its color, and leaves a word of the user's own open", () => {
    expect(compareMetadata({ ...none, label: "Red" }, { label: "red" }, "|")).toEqual({ differences: [], not_compared: [] });
    expect(compareMetadata({ ...none, label: "Red" }, { label: "blue" }, "|").differences).toHaveLength(1);
    expect(compareMetadata({ ...none, label: "To print" }, { label: "red" }, "|")).toMatchObject({ differences: [], not_compared: [{ field: "label" }] });
  });
});

describe("lr_read_sidecar", () => {
  useSessionHarness();
  let bridge = 0;
  let tools: Tools;
  let folder: string;
  let settings: Record<string, unknown>;
  beforeEach(() => {
    bridge = 0;
    folder = path.join(tmp, "raws");
    mkdirSync(folder);
    settings = catalog();
    tools = new Tools({
      client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test",
      ensureBridge: () => {
        bridge++;
        return client.waitConnected(2000).then(() => undefined);
      },
    });
    plugin.handlers.set("get_metadata", (p) => ok({ uuid: p["photo_uuid"], filename: `${String(p["photo_uuid"])}.NEF`, path: path.join(folder, `${String(p["photo_uuid"])}.NEF`), rating: 0, keywords: [], virtual_copy: false }));
    plugin.handlers.set("get_settings", (p) => ok({ uuid: p["photo_uuid"], filename: "x", settings }));
  });
  const put = (name: string, content: string | Buffer = "raw"): string => {
    writeFileSync(path.join(folder, name), content);
    return path.join(folder, name);
  };
  const read = (args: ReadSidecarArgs, budget?: { now: () => number; ms: number }) => tools.call((ctx, a: ReadSidecarArgs) => readSidecar(ctx, a, budget), args);
  type Row = Record<string, unknown>;
  const answer = async (args: ReadSidecarArgs) => (await read(args)).json as { photos: Row[]; failed: Row[] };

  it("compares a photo of the catalog, and writes nothing", async () => {
    const text = fileOf(catalog({ Exposure2012: 1 }), 'xmp:CreatorTool="Some program" xmp:Rating="2"');
    put("A.NEF");
    put("A.xmp", text);
    put("A.acr", "masks");
    const before = readdirSync(folder).map((f) => [f, readFileSync(path.join(folder, f), "utf8")]);
    const { photos } = await answer({ uuids: ["A"] });
    expect(photos).toMatchObject([
      { uuid: "A", verdict: "different", acr: { bytes: 5 }, develop: { differences: [{ setting: "exposure", in_file: 1, in_catalog: 0 }] }, metadata: { differences: [{ field: "rating", in_file: 2, in_catalog: 0 }] } },
    ]);
    expect(photos[0]!["xmp"]).toMatchObject({ sha256: createHash("sha256").update(text).digest("hex"), written_by: "Some program" });
    expect(photos[0]!["xmp"]).not.toHaveProperty("text");
    expect(readdirSync(folder).map((f) => [f, readFileSync(path.join(folder, f), "utf8")])).toEqual(before);
  });

  it("reads a raw that is not in the catalog without Lightroom, and says when the .xmp was made for another raw", async () => {
    put("B.XMP", xmp('crs:Contrast2012="+9" photoshop:SidecarForExtension="CR3"'));
    const { photos } = await answer({ files: [put("B.nef")] });
    expect(photos).toMatchObject([{ develop: { contrast: 9, profile: "Adobe Color" }, metadata: { rating: null }, xmp: { made_for: "CR3" }, acr: null }]);
    expect(bridge).toBe(0);
  });

  it("answers each photo it cannot read by itself", async () => {
    put("D.xmp", "<x");
    put("E.xmp", Buffer.alloc(MAX_SIDECAR_BYTES + 1, 32));
    put("F.xmp", Buffer.from([0xff, 0xfe, 0x3c, 0x00]));
    const files = [path.join(folder, "gone.NEF"), put("C.dng"), put("notes.txt"), put("D.NEF"), put("E.NEF"), put("F.NEF"), put("G.NEF")];
    const { photos, failed } = await answer({ files });
    expect(failed.map((f) => f["code"])).toEqual(["PHOTO_FILE_MISSING", "METADATA_INSIDE_FILE", "NOT_A_RAW", "SIDECAR_UNREADABLE", "SIDECAR_UNREADABLE", "SIDECAR_UNREADABLE"]);
    expect(photos).toEqual([{ file: path.join(folder, "G.NEF"), xmp: null, acr: null }]);
  });

  it.skipIf(process.platform === "win32")("does not follow a link", async () => {
    symlinkSync(put("secret.txt", xmp('crs:Contrast2012="1"')), path.join(folder, "H.xmp"));
    expect((await answer({ files: [put("H.NEF")] })).failed).toMatchObject([{ code: "SIDECAR_UNREADABLE" }]);
  });

  it("stops at its time limit and names the photos left", async () => {
    let t = 0;
    const out = await read({ files: [put("A.NEF"), put("B.NEF"), put("C.NEF")] }, { now: () => t++, ms: 2 });
    expect(out.json).toMatchObject({ photos: [{}, {}], not_read: [path.join(folder, "C.NEF")] });
  });

  it("takes uuids or files, not both or none, and only absolute paths", () => {
    const schema = SIDECAR_DEFS[0]!.schema;
    const file = path.join(folder, "A.NEF");
    expect([{}, { uuids: ["a"], files: [file] }, { files: ["A.NEF"] }, { uuids: ["a", "a"] }].map((a) => schema.safeParse(a).success)).toEqual([false, false, false, false]);
    expect([{ uuids: ["a"] }, { files: [file] }].map((a) => schema.safeParse(a).success)).toEqual([true, true]);
  });
});
