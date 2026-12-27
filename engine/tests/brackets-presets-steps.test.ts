// `npm run audit:check -- --brackets-presets` without Lightroom: its preset steps against a stand-in that keeps metadata and
// reads the preset files as Lightroom might, a restart included; and that nothing passes when every tool fails.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runBracketsPresets } from "../src/devtools/brackets-presets-steps.js";
import { PRESET, verdict, type Step } from "../src/devtools/library-check.js";
import { TEXT_KEYS, metadataPresetText, readMetadataPresets, textToWire } from "../src/library/index.js";
import type { Tools } from "../src/mcp/index.js";
import { plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

let appData: string;
let dir: string;
beforeEach(() => {
  appData = fs.mkdtempSync(path.join(os.tmpdir(), "avg-bp-"));
  vi.stubEnv("APPDATA", appData);
  dir = path.join(appData, "Adobe", "Lightroom", "Metadata Presets");
  fs.mkdirSync(dir, { recursive: true });
  const { text } = metadataPresetText(PRESET, { copyright: PRESET });
  fs.writeFileSync(path.join(dir, `${PRESET}.lrtemplate`), text.replace("\t\tuuid", '\t\t["com.adobe.copyrightInfoURL"] = "",\n\t\t["com.adobe.rightsUsageTerms"] = "",\n\t\tuuid'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(appData, { recursive: true, force: true });
});

const ok = (payload: unknown) => ({ ok: true as const, payload });
const check = (over: object = {}) => ({ tools: tools as Tools, say: () => undefined, steps: [] as Step[], photo: (end: string) => (end.startsWith("80180") ? "SIM-UUID" : "SIM-LIB-2"), uuids: ["SIM-UUID", "SIM-LIB-2"], run: "x", ask: async () => "y", answers: [] as string[], reconnect: async () => undefined, ...over });

it.each([["clears empty fields and lists a file at once", true, true], ["leaves empty fields alone and needs a restart", false, false]])("passes the preset steps when Lightroom %s", async (_, clears, atOnce) => {
  const held = new Map<string, Record<string, string>>();
  const of = (p: Record<string, unknown>) => held.get(p["photo_uuid"] as string) ?? Object.fromEntries(Object.values(TEXT_KEYS).map((k) => [k, ""]));
  const read = async () => (await readMetadataPresets([{ scope: "user", dir }])).files.map((f) => ({ name: f.names[1]!, id: f.id!, content: f.content as { fields: Record<string, string> } }));
  let known = await read();
  const listed = () => known.map(({ name, id }) => ({ name, id }));
  plugin.handlers.set("list_metadata_presets", () => ok({ presets: listed() }));
  plugin.handlers.set("get_metadata", (p) => ok({ uuid: p["photo_uuid"], filename: "a.NEF", ...of(p) }));
  plugin.handlers.set("set_iptc", (p) => {
    const { photo_uuid, ...text } = p as Record<string, string>;
    const before = of(p);
    held.set(photo_uuid!, { ...before, ...text });
    return ok({ uuid: photo_uuid, before, after: of(p) });
  });
  plugin.handlers.set("create_metadata_preset", async (p) => {
    const file = path.join(p["dir"] as string, p["file"] as string);
    fs.writeFileSync(file, p["text"] as string, { flag: "wx" });
    if (atOnce) known = await read();
    return ok({ path: file, presets: listed() });
  });
  plugin.handlers.set("apply_metadata_preset", (p) => {
    const before = of(p);
    const wire = Object.entries(textToWire(known.find((k) => k.id === p["preset_id"])!.content.fields)).filter(([, v]) => clears || v !== "");
    held.set(p["photo_uuid"] as string, { ...before, ...Object.fromEntries(wire) });
    return ok({ uuid: p["photo_uuid"], changes: wire.filter(([k, v]) => before[k] !== v).map(([field, after]) => ({ field, before: before[field], after })) });
  });
  const asked: string[] = [];
  const c = check({ ask: async (q: string) => (asked.push(q), "y"), reconnect: async () => { known = await read(); } });
  await runBracketsPresets(c);
  expect(verdict(c.steps.slice(1), c.answers, true)).toMatchObject({ worked: true });
  expect(c.steps[1]!.detail).toMatchObject({ seen: { empties: clears ? "CLEARED" : "LEFT ALONE" } });
  expect(asked).toHaveLength(atOnce ? 0 : 1);
  expect(fs.readdirSync(dir)).toEqual([`${PRESET}.lrtemplate`]); // its own two files are gone again
});

it("passes no step when every tool fails", async () => {
  const c = check({ tools: {} as Tools });
  await runBracketsPresets(c);
  expect(c.steps.length).toBeGreaterThan(2);
  expect(c.steps.filter((s) => s.ok)).toEqual([]);
});
