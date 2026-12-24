// `npm run library:check` (GitHub issue #309 group 1): the steps, the put-back and the verdict; the CLI
// (library-check-cli.ts) makes the photos, connects and asks Jim. Report: docs\reports\phase11\LIBRARY-309.md.
// Tools are called by name through TOOL_DEFS, arguments checked by their own schemas as the server does, so this file
// builds on a branch without the collection and metadata tools (their steps then say the tool is not there).
// Everything written is on photos the check imported and on names that start with PREFIX.

import { existsSync, renameSync } from "node:fs";
import { TOOL_DEFS, toToolError, type Tools } from "../mcp/index.js";

export const PREFIX = "AVG library check";
/** The metadata preset Jim makes once by hand: a plugin cannot make one. */
export const PRESET = "AVG check";

export type Json = Record<string, unknown>;
export type Step = { step: string; ok: boolean; ms: number; detail: unknown };
/** `one` and `two` are masters (a raw, a JPEG), `copy` a virtual copy of `one`. */
export type Photos = { one: string; two: string; copy: string; names: [string, string]; files: [string, string] };
/** What `step` needs (develop-panels-check.ts too). */
export type StepLog = { tools: Tools; say: (l: string) => void; steps: Step[] };
export type Check = StepLog & { photos: Photos; run: string; catalogPath: string; ask: (q: string) => Promise<string>; answers: string[] };

/** A tool's answer, or `{ code, details }` when it refused. */
export async function call(tools: Tools, name: string, args: Json): Promise<Json> {
  const def = TOOL_DEFS.find((d) => d.name === name);
  if (!def) return { code: "NO_SUCH_TOOL", message: `this engine has no ${name}` };
  try {
    return (await def.run(tools, def.schema.parse(args) as Json)).json;
  } catch (err) {
    const e = toToolError(err);
    return { code: e.code, message: e.message, details: e.details };
  }
}

const list = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
const first = (j: Json): Json => list(j, "photos")[0] ?? {};
const is = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** One step: `fn` answers what it saw, by name, and which of it is as it should be. */
export async function step(c: StepLog, name: string, fn: () => Promise<{ checks: Record<string, boolean>; detail: unknown }>): Promise<void> {
  c.say(`${name} ...`);
  const start = performance.now();
  const r = await fn().catch((err: unknown) => ({ checks: { "ran to its end": false }, detail: String(err) }));
  const wrong = Object.entries(r.checks).filter(([, ok]) => !ok).map(([k]) => k);
  const ms = Math.round(performance.now() - start);
  c.steps.push({ step: name, ok: wrong.length === 0, ms, detail: { wrong, seen: r.detail } });
  c.say(`  ${wrong.length === 0 ? "as expected" : `NOT as expected: ${wrong.join("; ")}`} (${(ms / 1000).toFixed(1)} s)`);
}

const orientation = async (c: Check, uuid: string): Promise<unknown> => {
  const develop = first(await call(c.tools, "lr_get_metadata", { uuids: [uuid], raw: true }))["develop"] as { sdk?: Json } | undefined;
  return develop?.sdk?.["orientation"];
};

async function lookup(c: Check): Promise<void> {
  const { one, copy, names } = c.photos;
  await step(c, "lr_get_catalog_info", async () => {
    const j = await call(c.tools, "lr_get_catalog_info", {});
    return { checks: { "the open catalog's path": (j["catalog"] as Json | null)?.["path"] === c.catalogPath, "platform windows": j["platform"] === "windows", features: list(j, "features").length > 0 }, detail: j };
  });
  await step(c, "lr_search_photos by exact names", async () => {
    const asked = [names[0], names[1].toLowerCase(), "AVG no such file.NEF"];
    const by = (await call(c.tools, "lr_search_photos", { file_names: asked }))["by_name"] as Json | undefined;
    const withCopies = (await call(c.tools, "lr_search_photos", { file_names: [names[0]], include_virtual_copies: true }))["by_name"] as Json | undefined;
    const many = [...Array.from({ length: 98 }, (_, i) => `AVG none ${i}.NEF`), ...names];
    const start = performance.now();
    const hundred = (await call(c.tools, "lr_search_photos", { file_names: many }))["by_name"] as Json | undefined;
    const ms = Math.round(performance.now() - start);
    return {
      checks: {
        "both found, one in another case": is(by?.["resolved"], { [asked[0] ?? ""]: one, [asked[1] ?? ""]: c.photos.two }),
        "the made-up name missing": is(by?.["missing"], [asked[2]]),
        "the virtual copy makes its name ambiguous": ((withCopies?.["ambiguous"] as Json | undefined)?.[names[0]] as unknown[] | undefined)?.includes(copy) === true,
        "100 names: 2 found, 98 missing": Object.keys((hundred?.["resolved"] as Json | undefined) ?? {}).length === 2 && list(hundred ?? {}, "missing").length === 98,
      },
      detail: { by, withCopies, hundred_ms: ms },
    };
  });
  await step(c, "lr_get_metadata with expect_catalog", async () => {
    const right = await call(c.tools, "lr_get_metadata", { uuids: [one], expect_catalog: c.catalogPath });
    const wrong = await call(c.tools, "lr_get_metadata", { uuids: [one], expect_catalog: "C:\\AVG\\other.lrcat" });
    return { checks: { "read in this catalog": first(right)["uuid"] === one, "last_edit_time there": "last_edit_time" in first(right), "another catalog refused": wrong["code"] === "WRONG_CATALOG" }, detail: { last_edit_time: first(right)["last_edit_time"], catalog: right["catalog"], wrong } };
  });
}

async function rotate(c: Check): Promise<void> {
  const { one, two, copy } = c.photos;
  const start = { one: await orientation(c, one), copy: await orientation(c, copy), two: await orientation(c, two) };
  await step(c, "lr_rotate_photos right, the raw and the JPEG", async () => {
    const j = await call(c.tools, "lr_rotate_photos", { uuids: [one, two], direction: "right" });
    return { checks: { "orientations readable": Object.values(start).every((o) => typeof o === "string"), "both changed": j["changed"] === 2, "none failed": list(j, "failed").length === 0, "the virtual copy did not turn": is(await orientation(c, copy), start.copy) }, detail: { start, j } };
  });
  c.answers.push(await c.ask(`In Lightroom's Library grid (press G), find the photos whose names start with "${c.photos.names[0].slice(0, 9)}". Are ${c.photos.names[0]} (the original, not its virtual copy) and ${c.photos.names[1]} turned a quarter turn to the right, lying on their side?`));
  await step(c, "lr_rotate_photos left, back again", async () => {
    const j = await call(c.tools, "lr_rotate_photos", { uuids: [one, two], direction: "left" });
    const now = { one: await orientation(c, one), copy: await orientation(c, copy), two: await orientation(c, two) };
    return { checks: { "both changed": j["changed"] === 2, "as at the start": is(now, start) }, detail: { j, now } };
  });
}

async function smartPreviews(c: Check): Promise<void> {
  const { one, copy, files } = c.photos;
  const run = (uuids: string[], action: string, more: Json = {}) => call(c.tools, "lr_smart_previews", { uuids, action, ...more });
  await step(c, "lr_smart_previews build", async () => {
    const before = await run([one], "status");
    const j = await run([one], "build");
    const copyNow = await run([copy], "status");
    return { checks: { "absent before": first(before)["smart_preview"] === "absent", "present after": first(j)["after"] === "present" }, detail: { before, j, copy: first(copyNow)["smart_preview"] } };
  });
  await step(c, "lr_smart_previews with the original away", async () => {
    renameSync(files[0], `${files[0]}.away`);
    let seen: Json, removed: Json;
    try {
      seen = await run([one], "status");
      removed = await run([one], "remove", { confirm: true });
    } finally {
      renameSync(`${files[0]}.away`, files[0]);
    }
    return { checks: { "status says offline": first(seen)["original"] === "offline", "remove refused": list(removed, "failed")[0]?.["code"] === "ORIGINAL_OFFLINE" }, detail: { seen, removed } };
  });
  await step(c, "lr_smart_previews remove", async () => {
    const unconfirmed = await run([one], "remove");
    const j = await run([one], "remove", { confirm: true });
    return { checks: { "refused without confirm": unconfirmed["code"] === "CONFIRM_REQUIRED", "absent after": first(j)["after"] === "absent", "the original still on disk": existsSync(files[0]) }, detail: { unconfirmed, j } };
  });
}

async function metadata(c: Check): Promise<void> {
  const { one, two } = c.photos;
  const rights = { rights_usage_terms: "AVG check terms", copyright_info_url: "https://example.com/avg", creator_website: "https://example.com/me" };
  await step(c, "lr_set_iptc rights and website", async () => {
    const j = await call(c.tools, "lr_set_iptc", { uuids: [one], ...rights });
    const read = first(await call(c.tools, "lr_get_metadata", { uuids: [one] }));
    return { checks: { "none failed": is(j["failed"], []), "all three read back": Object.entries(rights).every(([k, v]) => read[k] === v) }, detail: j };
  });
  const presets = () => call(c.tools, "lr_list_presets", { kind: "metadata" });
  const has = (j: Json) => list(j, "presets").some((p) => p["name"] === PRESET);
  if (!has(await presets())) {
    c.answers.push(await c.ask(
      `Lightroom has no metadata preset "${PRESET}" yet. In the Library module choose Metadata > Edit Metadata Presets. Type AVG check in the Copyright field and tick its box, leave every other box unticked, ` +
        `open the Preset list at the top, choose Save Current Settings as New Preset, name it ${PRESET}, click Create, then Done. Is that done?`,
    ));
  }
  await step(c, "lr_list_presets metadata and lr_apply_metadata_preset", async () => {
    const listed = await presets();
    const args = { uuids: [two], preset_name: PRESET };
    const unconfirmed = await call(c.tools, "lr_apply_metadata_preset", { ...args, confirm: false });
    const j = await call(c.tools, "lr_apply_metadata_preset", { ...args, confirm: true });
    const again = await call(c.tools, "lr_apply_metadata_preset", { ...args, confirm: true });
    const after = (first(j)["after"] as Json | undefined) ?? {};
    return {
      checks: { "the preset is listed": has(listed), "refused without confirm": unconfirmed["code"] === "CONFIRM_REQUIRED", "the copyright changed": typeof after["copyright"] === "string" && after["copyright"] !== "", "a second time changes nothing": list(again, "failed")[0]?.["code"] === "NOTHING_CHANGED" },
      detail: { listed, unconfirmed, j, again },
    };
  });
  await step(c, "lr_set_keyword_synonyms", async () => {
    const path = `${PREFIX} ${c.run}`;
    await call(c.tools, "lr_set_keywords", { uuids: [one], add: [path] });
    const set = await call(c.tools, "lr_set_keyword_synonyms", { path, synonyms: ["Alpha", "Beta"] });
    const changed = await call(c.tools, "lr_set_keyword_synonyms", { path, add: ["Gamma"], remove: ["alpha"] });
    const cleared = await call(c.tools, "lr_set_keyword_synonyms", { path, synonyms: [] });
    const sorted = (j: Json) => (Array.isArray(j["after"]) ? [...(j["after"] as string[])].sort() : j["after"]);
    return { checks: { "two set": is(sorted(set), ["Alpha", "Beta"]), "one added, one removed": is(sorted(changed), ["Beta", "Gamma"]), cleared: is(cleared["after"], []) }, detail: { set, changed, cleared } };
  });
}

async function collections(c: Check): Promise<void> {
  const [a, b] = [`${PREFIX} A ${c.run}`, `${PREFIX} B ${c.run}`];
  const made = await call(c.tools, "lr_create_collection", { name: "Birds", set: `${a} / Inner` });
  await call(c.tools, "lr_create_collection", { name: "Other", set: b });
  const id = made["id"];
  const edit = (args: Json) => call(c.tools, "lr_edit_collection", { collection_id: id, ...args });
  await call(c.tools, "lr_add_to_collection", { collection_id: id, uuids: [c.photos.one, c.photos.copy] });
  await step(c, "lr_edit_collection rename, move, and both", async () => {
    const renamed = await edit({ new_name: "Owls" });
    const caseOnly = await edit({ new_name: "owls" });
    const moved = await edit({ move_to: b });
    const top = await edit({ move_to: "/", new_name: `${PREFIX} top ${c.run}` });
    const taken = await edit({ move_to: b, new_name: "OTHER" });
    const back = await edit({ move_to: `${a} / Inner`, new_name: "Birds" });
    const held = await call(c.tools, "lr_search_photos", { collection_id: id });
    const at = (j: Json) => [(j["after"] as Json | undefined)?.["name"], (j["after"] as Json | undefined)?.["set"]];
    return {
      checks: { renamed: at(renamed)[0] === "Owls", "a change of case": at(caseOnly)[0] === "owls", moved: at(moved)[1] === b, "to the top level, renamed": is(at(top), [`${PREFIX} top ${c.run}`, null]), "a name already there refused": taken["code"] === "ALREADY_EXISTS", "back where it was": is(at(back), ["Birds", `${a} / Inner`]), "still its 2 photos": held["count"] === 2 },
      detail: { renamed, caseOnly, moved, top, taken, back },
    };
  });
  await step(c, "smart collection rules read, replaced and put back", async () => {
    const rules = { filename: "AVG", keywords: ["AVG none"], rating: 3, start_date: "2026-01-01", end_date: "2026-12-31", flag: "pick", color_label: "red", edited: true, file_type: "RAW", iso: 400 };
    const smart = await call(c.tools, "lr_create_smart_collection", { name: "Smart", set: a, ...rules });
    const read = async () => first({ photos: list(await call(c.tools, "lr_list_collections", { collection_id: smart["id"] }), "collections") });
    const before = await read();
    const changed = await call(c.tools, "lr_edit_collection", { collection_id: smart["id"], rules: { rating: 4 } });
    const now = await read();
    const back = await call(c.tools, "lr_edit_collection", { collection_id: smart["id"], rules });
    const same = (x: unknown) => typeof x === "object" && x !== null && Object.keys(x).length === Object.keys(rules).length && Object.entries(rules).every(([k, v]) => is((x as Json)[k], v));
    return { checks: { "read as the filters it was made from": before["editable"] === true && same(before["rules"]), replaced: is(now["rules"], { rating: 4 }), "put back": same((back["after"] as Json | undefined)?.["rules"]) }, detail: { before, changed, now, back } };
  });
  await step(c, "lr_delete_collection on two sets", async () => {
    const full = await call(c.tools, "lr_delete_collection", { collection_set: a, confirm: true });
    const gone = await call(c.tools, "lr_delete_collection", { collection_set: a, delete_contents: true, confirm: true });
    const other = await call(c.tools, "lr_delete_collection", { collection_set: b, delete_contents: true, confirm: true });
    const members = list((gone["before"] as Json | undefined) ?? {}, "collections").find((x) => x["name"] === "Birds")?.["member_uuids"] as string[] | undefined;
    const left = list(await call(c.tools, "lr_list_collections", { limit: 500 }), "collections").filter((x) => `${String(x["set"] ?? "")}${String(x["name"])}`.startsWith(PREFIX));
    const photo = first(await call(c.tools, "lr_get_metadata", { uuids: [c.photos.one] }))["uuid"];
    return { checks: { "refused while not empty": full["code"] === "SET_NOT_EMPTY", "both deleted": gone["deleted"] === true && other["deleted"] === true, "its photos listed": members?.length === 2, "nothing left": left.length === 0, "the photos stay": photo === c.photos.one }, detail: { full, gone, other, left } };
  });
  c.answers.push(await c.ask(`In Lightroom's Collections panel (Library, left), is there no collection or set whose name starts with "${PREFIX}"?`));
}

async function snapshots(c: Check): Promise<void> {
  await step(c, "lr_delete_snapshot, quicker on 16.1", async () => {
    const uuid = c.photos.one;
    const made = await call(c.tools, "lr_create_snapshot", { uuid, name: `AVG check ${c.run}` });
    const id = (made["snapshot"] as Json | undefined)?.["id"];
    const start = performance.now();
    const j = await call(c.tools, "lr_delete_snapshot", { uuid, snapshot_id: id, confirm: true });
    const ms = Math.round(performance.now() - start);
    const left = list(await call(c.tools, "lr_list_snapshots", { uuid }), "snapshots").some((s) => s["id"] === id);
    return { checks: { made: typeof id === "string", deleted: j["code"] === undefined && !left }, detail: { made, j, delete_ms: ms } };
  });
}

/** Every group runs whether the one before worked or not. */
export async function runSteps(c: Check): Promise<void> {
  for (const group of [lookup, metadata, collections, smartPreviews, rotate, snapshots]) {
    await group(c).catch((err: unknown) => c.steps.push({ step: `${group.name} stopped`, ok: false, ms: 0, detail: String(err) }));
  }
}

export function verdict(steps: Step[], answers: string[], putBack: boolean): { worked: boolean; lines: string[] } {
  const yes = (ok: boolean): string => (ok ? "YES" : "NO ");
  const lines = steps.map((s) => `${yes(s.ok)} ${s.step}${s.ok ? "" : `: ${((s.detail as { wrong?: string[] }).wrong ?? [String(s.detail)]).join("; ")}`}`);
  for (const [i, a] of answers.entries()) lines.push(`${yes(a === "y")} Jim's answer ${i + 1}: ${a}`);
  return { worked: steps.length > 0 && steps.every((s) => s.ok) && answers.every((a) => a === "y") && putBack, lines };
}
