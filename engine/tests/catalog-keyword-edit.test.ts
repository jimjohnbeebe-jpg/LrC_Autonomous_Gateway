// lr_edit_keyword and lr_list_keywords' details (GitHub issue #376) through the Tools class against the simulated
// Lightroom (helpers/lightroom-sim-keywords.ts), and the steps of `npm run keywords:check` on it.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEYWORDS_CHECK } from "../src/devtools/keywords-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { ORGANIZE_DEFS } from "../src/mcp/defs-organize.js";
import { toToolError, type ToolError } from "../src/mcp/index.js";
import { editKeyword, type EditKeywordArgs } from "../src/mcp/tools-keyword-edit.js";
import { client, lr, plugin, sent, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
afterEach(() => vi.restoreAllMocks());

const edit = async (args: EditKeywordArgs) => (await tools.call(editKeyword, args)).json;
const fails = async (args: EditKeywordArgs): Promise<ToolError> => edit(args).then(() => { throw new Error("expected the call to fail"); }, toToolError);
const valid = (args: unknown) => ORGANIZE_DEFS.find((d) => d.name === "lr_edit_keyword")!.schema.safeParse(args).success;

describe("lr_edit_keyword", () => {
  it("moves a keyword and says how to put it back, which does", async () => {
    const j = await edit({ path: " Animals | bird ", move_to: "places" });
    expect(sent("edit_keyword")).toEqual([{ path: "Animals|bird", parent_path: "places" }]);
    expect(j).toMatchObject({ changed: true, before: { path: "Animals|bird" }, after: { path: "Places|bird" }, undo: 'To put it back, call lr_edit_keyword with path "Places|bird" and move_to "Animals".' });
    expect(j).not.toHaveProperty("created");
    expect(await edit({ path: "Places|bird", move_to: "Animals" })).toMatchObject({ after: { path: "Animals|bird" } });
  });

  it('takes "/" as the top level, in the undo too', async () => {
    expect(await edit({ path: "Places|Europe", move_to: "/" })).toMatchObject({ after: { path: "Europe" } });
    expect(sent("edit_keyword")).toEqual([{ path: "Places|Europe", parent_path: "" }]);
    expect((await edit({ path: "heron", move_to: "Animals" }))["undo"]).toMatch(/move_to "\/"/);
  });

  it("makes parents when asked and says they stay", async () => {
    expect((await fails({ path: "heron", move_to: "Wildlife|Birds" })).code).toMatch(/unknown_parent/i);
    const j = await edit({ path: "heron", move_to: "Wildlife|Birds", create_parents: true });
    expect(j).toMatchObject({ after: { path: "Wildlife|Birds|heron" }, created: ["Wildlife", "Wildlife|Birds"], created_note: expect.stringContaining("only the user can delete them") });
  });

  it("sets the export flag, with the undo; nothing changed is said so, with no undo", async () => {
    const j = await edit({ path: "heron", include_on_export: false });
    expect(j).toMatchObject({ changed: true, before: { include_on_export: true }, after: { include_on_export: false }, undo: expect.stringContaining("include_on_export true") });
    const again = await edit({ path: "heron", include_on_export: false });
    expect(again["changed"]).toBe(false);
    expect(again).not.toHaveProperty("undo");
    const listed = (await tools.listKeywords({ query: "heron", details: true })).json["keywords"];
    expect(listed).toEqual([{ path: "heron", include_on_export: false, synonyms: [] }]);
    expect((await tools.listKeywords({ query: "heron" })).json["keywords"]).toEqual(["heron"]);
  });

  it("fails, with what it was and is and the undo of the part that happened, when Lightroom did not take all of it", async () => {
    const state = (p: string, on: boolean) => ({ path: p, include_on_export: on, children: 0, photo_count: 0 });
    const answer = (payload: unknown) => plugin.handlers.set("edit_keyword", () => ({ ok: true, payload }));
    answer({ before: state("heron", true), after: state("Animals|heron", true), created: [], write_error: "Lightroom refused the Include on Export flag" });
    const e = await fails({ path: "heron", move_to: "Animals", include_on_export: false });
    expect(e.code).toBe("KEYWORD_NOT_CHANGED");
    expect(e.details).toMatchObject({ before: { path: "heron" }, after: { path: "Animals|heron" }, undo: expect.stringContaining('move_to "/"') });
    answer({ before: state("heron", true), after: state("heron", true), created: [] });
    expect((await fails({ path: "heron", move_to: "Animals" })).message).toMatch(/read back heron, not Animals\|heron/);
    expect((await fails({ path: "heron", include_on_export: false })).message).toMatch(/read back include_on_export true/);
    answer({ before: state("heron", true), after_error: "gone", created: ["Animals"] });
    expect((await fails({ path: "heron", move_to: "Animals" })).details).toMatchObject({ after: null, created: ["Animals"], created_note: expect.stringContaining("stay in the Keyword List") });
  });

  it("refuses details from an older plugin, which answers the paths alone; an empty page is not that", async () => {
    plugin.handlers.set("list_keywords", () => ({ ok: true, payload: { count: 1, keywords: ["heron"] } }));
    await expect(tools.listKeywords({ details: true })).rejects.toMatchObject({ code: "PLUGIN_TOO_OLD" });
    expect((await tools.listKeywords({})).json["keywords"]).toEqual(["heron"]);
    plugin.handlers.set("list_keywords", () => ({ ok: true, payload: { count: 0, keywords: [], details: [] } }));
    expect((await tools.listKeywords({ query: "none", details: true })).json["keywords"]).toEqual([]);
  });

  it("needs move_to or include_on_export, and whole levels", () => {
    expect(valid({ path: "a" })).toBe(false);
    expect(valid({ path: "a", move_to: "" })).toBe(false);
    expect(valid({ path: "a", move_to: "b||c" })).toBe(false);
    expect(valid({ path: "a", move_to: "/" })).toBe(true);
    expect(valid({ path: "a", move_to: "", include_on_export: false })).toBe(true);
  });
});

describe("npm run keywords:check", () => {
  /** What the sim lacks: synonyms (by last level, so a move keeps them) and exported files that name the photo's keywords. */
  async function check(exports: (k: string) => boolean): Promise<string[]> {
    const synonyms = new Map<string, string[]>();
    const leaf = (p: string) => p.slice(p.lastIndexOf("|") + 1);
    plugin.handlers.set("keyword_synonyms", (p) => ({ ok: true, payload: { path: p["path"], synonyms: [] } }));
    plugin.handlers.set("set_keyword_synonyms", (p) => {
      synonyms.set(leaf(String(p["path"])), p["synonyms"] as string[]);
      return { ok: true, payload: { path: p["path"], before: [], after: p["synonyms"] } };
    });
    const list = plugin.handlers.get("list_keywords")!;
    plugin.handlers.set("list_keywords", (p, id) => {
      const r = list(p, id) as { ok: true; payload: { keywords: string[]; details: Array<{ synonyms: string[] }> } };
      r.payload.details.forEach((d, i) => { d.synonyms = synonyms.get(leaf(r.payload.keywords[i] as string)) ?? []; });
      return r;
    });
    // The export tool itself is catalog-files.test.ts's; its path rules are Windows'.
    vi.spyOn(tools, "exportPhotos").mockImplementation(async (args) => {
      const held = lr.library.find(args.uuids[0] as string)!.keywords.filter(exports).map(leaf);
      writeFileSync(path.join(String(args.folder), "one.jpg"), held.join());
      return { json: {} };
    });
    const steps: Step[] = [];
    const outDir = path.join(tmp, "out");
    mkdirSync(outDir, { recursive: true });
    await KEYWORDS_CHECK.steps({ tools, client, say: () => undefined, steps, photos: ["SIM-UUID", "SIM-LIB-3"], prefix: "AVGkeywords", outDir });
    return steps.filter((s) => !s.ok).map((s) => `${s.step}: ${(s.detail as { wrong: string[] }).wrong.join("; ")}`);
  }

  it("passes on a Lightroom that does as asked", async () => {
    expect(await check((k) => !lr.library.unexported.includes(k))).toEqual([]);
  });

  it("fails when the flag does not keep the keyword out of the file", async () => {
    expect(await check(() => true)).toEqual([expect.stringMatching(/not in the file then/)]);
  });
});
