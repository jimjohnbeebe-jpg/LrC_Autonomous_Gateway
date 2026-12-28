// The steps of `npm run keywords:check` (GitHub issue #376): lr_edit_keyword's moves and Include on Export flag, on keywords
// of its own and two photos the check draws and imports. Two things are answers: that the flag keeps a keyword out of an
// exported file, and that a child keeps its own flag. No tool can delete a keyword, so the run's keywords stay in the
// throwaway catalog, all under one named by its prefix. Report: docs\reports\phase11\KEYWORDS-376.md.

import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { call, step, type Json } from "./library-check.js";
import { refusedAs, type PhotoCheck, type PhotoCheckPlan } from "./drawn-photo-check.js";

const rows = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const edit = (c: PhotoCheck, args: Json): Promise<Json> => call(c.tools, "lr_edit_keyword", args);
const heldBy = async (c: PhotoCheck, uuid: string): Promise<string[]> => ((rows(await call(c.tools, "lr_get_metadata", { uuids: [uuid] }), "photos")[0]?.["keywords"] as string[] | undefined) ?? []).slice().sort();
const listed = async (c: PhotoCheck, root: string): Promise<Json[]> => rows(await call(c.tools, "lr_list_keywords", { query: root, details: true, limit: 100 }), "keywords");
const at = (list: Json[], p: string): Json | undefined => list.find((k) => k["path"] === p);

/** Whether an exported JPEG of the photo holds the text; keywords stand in a file's metadata as plain text. */
async function inFile(c: PhotoCheck, uuid: string, name: string, text: string): Promise<boolean> {
  const folder = path.join(c.outDir, name);
  mkdirSync(folder, { recursive: true });
  const j = await call(c.tools, "lr_export_photos", { uuids: [uuid], folder, format: "jpeg", long_edge: 400 });
  const file = readdirSync(folder).find((f) => /\.jpe?g$/i.test(f));
  if (file === undefined) throw new Error(`no file was exported: ${JSON.stringify(j).slice(0, 400)}`);
  return readFileSync(path.join(folder, file)).includes(text);
}

async function moves(c: PhotoCheck, root: string): Promise<void> {
  const [one, two] = c.photos as [string, string];
  await step(c, "a keyword moves under a new parent with its child, synonyms and photos", async () => {
    await call(c.tools, "lr_set_keywords", { uuids: [one], add: [`${root}|Heron|Grey`] });
    await call(c.tools, "lr_set_keywords", { uuids: [two], add: [`${root}|Heron`] });
    await call(c.tools, "lr_set_keyword_synonyms", { path: `${root}|Heron`, synonyms: ["Ardea"] });
    const wrongParent = await edit(c, { path: `${root}|Heron`, move_to: `${root}|Birds|Waders` });
    const j = await edit(c, { path: `${root}|Heron`, move_to: `${root}|Birds|Waders`, create_parents: true });
    const now = `${root}|Birds|Waders|Heron`;
    const list = await listed(c, root);
    const [a, b] = [await heldBy(c, one), await heldBy(c, two)];
    return {
      checks: {
        "refused while the parent does not exist": wrongParent["code"] === "UNKNOWN_PARENT",
        "the parents were made": same(j["created"], [`${root}|Birds`, `${root}|Birds|Waders`]),
        "read back at its new place": (j["after"] as Json | undefined)?.["path"] === now,
        "one child, one photo, before and after": [j["before"], j["after"]].every((s) => (s as Json | undefined)?.["children"] === 1 && (s as Json)["photo_count"] === 1),
        "the list shows it there, the child too, and not where it was": at(list, now) !== undefined && at(list, `${now}|Grey`) !== undefined && at(list, `${root}|Heron`) === undefined,
        "synonyms kept": same(at(list, now)?.["synonyms"], ["Ardea"]),
        "both photos show the new path": a.includes(`${now}|Grey`) && b.includes(now),
      },
      detail: { wrongParent, j, list, a, b },
    };
  });
  await step(c, "to the top level and back", async () => {
    const leaf = `${root} top`;
    await call(c.tools, "lr_set_keywords", { uuids: [two], add: [`${root}|${leaf}`] });
    const up = await edit(c, { path: `${root}|${leaf}`, move_to: "/" });
    const back = await edit(c, { path: leaf, move_to: root });
    return { checks: { "top level": (up["after"] as Json | undefined)?.["path"] === leaf, "back": (back["after"] as Json | undefined)?.["path"] === `${root}|${leaf}` }, detail: { up, back } };
  });
  await step(c, "refused: under itself, under its own child, and where the name is taken", async () => {
    const heron = `${root}|Birds|Waders|Heron`;
    await call(c.tools, "lr_set_keywords", { uuids: [two], add: [`${root}|heron`] });
    const itself = await edit(c, { path: heron, move_to: heron });
    const child = await edit(c, { path: heron, move_to: `${heron}|Grey` });
    const taken = await edit(c, { path: heron, move_to: root });
    const list = await listed(c, root);
    return { checks: { itself: itself["code"] === "MOVE_INTO_ITSELF", "its child": child["code"] === "MOVE_INTO_ITSELF", "name taken, case aside": taken["code"] === "KEYWORD_EXISTS", "nothing moved": at(list, heron) !== undefined && at(list, `${heron}|Grey`) !== undefined }, detail: { itself, child, taken, list } };
  });
}

async function flags(c: PhotoCheck, root: string): Promise<void> {
  const one = c.photos[0] as string;
  const [parent, leaf] = [`${root}|Private`, `Client${c.prefix}`];
  await step(c, "Include on Export off keeps the keyword out of an exported file", async () => {
    await call(c.tools, "lr_set_keywords", { uuids: [one], add: [`${parent}|${leaf}`] });
    const withIt = await inFile(c, one, "included", leaf);
    const off = await edit(c, { path: `${parent}|${leaf}`, include_on_export: false });
    const read = at(await listed(c, root), `${parent}|${leaf}`);
    const without = await inFile(c, one, "left-out", leaf);
    const on = await edit(c, { path: `${parent}|${leaf}`, include_on_export: true });
    c.say(`  ANSWER: the exported file ${withIt ? "holds" : "does not hold"} the keyword with the flag on and ${without ? "holds" : "does not hold"} it with the flag off`);
    return { checks: { "in the file at first": withIt, "read back off": (off["after"] as Json | undefined)?.["include_on_export"] === false && read?.["include_on_export"] === false, "not in the file then": !without, "and on again": (on["after"] as Json | undefined)?.["include_on_export"] === true }, detail: { off, read, on } };
  });
  await step(c, "a parent's flag, and a move with the flag in one call", async () => {
    await edit(c, { path: parent, include_on_export: false });
    const child = at(await listed(c, root), `${parent}|${leaf}`)?.["include_on_export"];
    c.say(`  ANSWER: with its parent's flag off, a child's own flag is ${child === true ? "still on" : "off too"}`);
    const both = await edit(c, { path: `${parent}|${leaf}`, move_to: root, include_on_export: false });
    const after = both["after"] as Json | undefined;
    return { checks: { "the child keeps its own flag": child === true, "moved and off": after?.["path"] === `${root}|${leaf}` && after["include_on_export"] === false }, detail: { child, both } };
  });
}

export const KEYWORDS_CHECK: PhotoCheckPlan = {
  id: "keywords",
  title: "Keywords check",
  count: 2,
  needs: (client) => refusedAs(client, "edit_keyword", { path: "none" }, /parent_path or include_on_export/),
  steps: async (c) => {
    await moves(c, c.prefix);
    await flags(c, c.prefix);
  },
  cleanup: async (c) => {
    c.say(`The keyword ${c.prefix} and those under it stay in this throwaway catalog: no tool can delete a keyword.`);
    return null;
  },
};
