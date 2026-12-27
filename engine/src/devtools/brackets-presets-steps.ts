// The steps of `npm run audit:check -- --brackets-presets` (GitHub issues #336 and #330), on copies of Jim's own bracketed
// photos; the CLI (audit-check-cli.ts) imports the copies and puts everything back. What Lightroom does with an empty field
// of a preset, whether it takes our field names, and whether it lists a new preset file without a restart are questions
// here: the first and the last are recorded, not judged. Report: docs\reports\phase11\BRACKETS-PRESETS.md.

import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { TEXT_FIELDS, type IptcText } from "../library/index.js";
import { call, PRESET, step, type Json, type StepLog } from "./library-check.js";

const SHOOTS = "G:\\Media\\Photos\\Archive - Jim";
const BRACKETS = path.join(SHOOTS, "2026", "2026-09-23", "20260923-_OZ");
const BURST = path.join(SHOOTS, "2024", "2024-11-29", "20241129-_DSC");
/** Two brackets, the second with its HDR merge, and a burst that auto ISO moved by 1.7 EV. Only read. */
export const BRACKET_FILES = [...["80180", "80181", "80182", "80223", "80224", "80225"].map((n) => `${BRACKETS}${n}.NEF`), `${BRACKETS}80223-HDR.dng`, ...["0052", "0053", "0054"].map((n) => `${BURST}${n}.NEF`)];

export type BracketCheck = StepLog & { /** uuid by the end of the file's name, "80223-HDR.dng". */ photo: (end: string) => string; uuids: string[]; run: string; ask: (q: string) => Promise<string>; answers: string[]; reconnect: () => Promise<void> };

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const first = (j: Json): Json => list(j["photos"])[0] ?? {};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

async function brackets(c: BracketCheck): Promise<void> {
  await step(c, "#336: two brackets and an HDR merge listed apart, the burst grouped as before", async () => {
    let j = await call(c.tools, "lr_find_duplicates", { uuids: c.uuids });
    for (let i = 0; j["complete"] === false && i < 20; i++) j = await call(c.tools, "lr_find_duplicates", { uuids: c.uuids });
    const of = (rows: unknown) => list(rows).map((p) => p["uuid"]);
    const found = list(j["brackets"]);
    const groups = list(j["groups"]);
    const ids = (...ends: string[]) => ends.map((e) => c.photo(e));
    return {
      checks: {
        "read to its end": j["complete"] === true, "two brackets, dark to bright": same(found.map((b) => of(b["frames"])), [ids("80181.NEF", "80180.NEF", "80182.NEF"), ids("80224.NEF", "80223.NEF", "80225.NEF")]),
        "the merge with its frames": same(found.map((b) => of(b["merges"])), [[], ids("80223-HDR.dng")]), "no keeper in a bracket": found.every((b) => !("suggested_keeper" in b)),
        "nothing to review": found.every((b) => b["needs_review"] === false),
        "the burst is the only group": groups.length === 1 && same(of(groups[0]?.["photos"]).sort(), ids("0052.NEF", "0053.NEF", "0054.NEF").sort()),
      },
      detail: j,
    };
  });
}

async function emptyFields(c: BracketCheck): Promise<void> {
  const uuid = c.photo("80180.NEF");
  await step(c, `#330: the dry run of "${PRESET}", then what its empty fields do`, async () => {
    const before = { copyright: "before", copyright_info_url: "https://before.test", rights_usage_terms: "before", city: "Before" };
    await call(c.tools, "lr_set_iptc", { uuids: [uuid], ...before });
    const listed = list((await call(c.tools, "lr_list_presets", { kind: "metadata" }))["presets"]).find((p) => p["name"] === PRESET);
    const dry = await call(c.tools, "lr_apply_metadata_preset", { uuids: [uuid], preset_name: PRESET, dry_run: true });
    const untouched = first(await call(c.tools, "lr_get_metadata", { uuids: [uuid] }));
    const applied = await call(c.tools, "lr_apply_metadata_preset", { uuids: [uuid], preset_name: PRESET, confirm: true });
    const after = first(await call(c.tools, "lr_get_metadata", { uuids: [uuid] }));
    const [url, terms] = [after["copyright_info_url"], after["rights_usage_terms"]];
    const empties = url === "" && terms === "" ? "CLEARED" : url === before.copyright_info_url && terms === before.rights_usage_terms ? "LEFT ALONE" : "MIXED";
    c.say(`  A preset's empty fields: ${empties}`);
    return {
      checks: {
        "its fields are listed": obj(listed?.["fields"])["copyright"] === "AVG check", "current and new shown": same(obj(first(dry)["changes"])["copyright"], { current: "before", new: "AVG check" }),
        "the dry run wrote nothing": untouched["copyright"] === "before", "applied as shown": after["copyright"] === "AVG check", "a field not in the file is left alone": after["city"] === "Before", "the empty fields behave alike": empties !== "MIXED",
      },
      detail: { empties, listed, dry, applied, after },
    };
  });
}

async function create(c: BracketCheck): Promise<void> {
  const all = Object.fromEntries(TEXT_FIELDS.map((f) => [f, f === "iso_country_code" ? "NO" : `AVG ${f} é "q"`])) as IptcText;
  const presets = [{ name: `AVG probe ${c.run} all`, fields: all as Partial<IptcText> }, { name: `AVG probe ${c.run} city`, fields: { city: "Only this" } }];
  const files: string[] = [];
  try {
    let restart = false;
    await step(c, "#330: two presets shown, then written; the same name refused", async () => {
      const shown = await call(c.tools, "lr_create_metadata_preset", presets[0]!);
      const made = [];
      for (const p of presets) made.push(await call(c.tools, "lr_create_metadata_preset", { ...p, confirm: true }));
      files.push(...made.map((m) => m["file"]).filter((f) => typeof f === "string"));
      restart = made.some((m) => m["restart_needed"] === true);
      const bytes = files.map((f) => readFileSync(f, "utf8"));
      const again = await call(c.tools, "lr_create_metadata_preset", { ...presets[0]!, confirm: true });
      c.say(`  Listed without a restart: ${restart ? "NO" : "YES"}`);
      return { checks: { "nothing written before the yes": shown["written"] === false, "both written": files.length === 2, "the name refused": again["code"] === "PRESET_EXISTS", "no file changed": same(bytes, files.map((f) => readFileSync(f, "utf8"))) }, detail: { restart, shown, made, again } };
    });
    if (files.length === 0) return;
    if (restart) {
      c.answers.push(await c.ask("Quit Lightroom (File > Exit), start it again with the same catalog, and wait until your photos show. Is that done?"));
      await c.reconnect();
    }
    await step(c, "#330: Lightroom lists the new presets, and each writes its own fields and nothing else", async () => {
      const [one, two] = [c.photo("80180.NEF"), c.photo("80181.NEF")];
      const listed = list((await call(c.tools, "lr_list_presets", { kind: "metadata", query: `AVG probe ${c.run}` }))["presets"]);
      const full = await call(c.tools, "lr_apply_metadata_preset", { uuids: [two], preset_name: presets[0]!.name, confirm: true });
      const got = first(await call(c.tools, "lr_get_metadata", { uuids: [two] }));
      const single = await call(c.tools, "lr_apply_metadata_preset", { uuids: [one], preset_name: presets[1]!.name, confirm: true });
      const wrong = TEXT_FIELDS.filter((f) => got[f] !== all[f]);
      return { checks: { "both listed with their fields": same(listed.map((p) => p["fields"]), presets.map((p) => p.fields)), [`all ${TEXT_FIELDS.length} fields written${wrong.length > 0 ? ` (not: ${wrong.join(", ")})` : ""}`]: wrong.length === 0, "only the city changed": same(first(single)["after"], { city: "Only this" }) }, detail: { listed, full, got, single } };
    });
  } finally {
    for (const f of files) if (path.basename(f).startsWith(`AVG probe ${c.run}`)) rmSync(f, { force: true });
  }
}

export async function runBracketsPresets(c: BracketCheck): Promise<void> {
  for (const group of [brackets, emptyFields, create]) {
    await group(c).catch((err: unknown) => c.steps.push({ step: `${group.name} stopped`, ok: false, ms: 0, detail: String(err) }));
  }
}
