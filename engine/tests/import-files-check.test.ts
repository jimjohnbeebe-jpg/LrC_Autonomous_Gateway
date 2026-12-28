// `npm run import-files:check`'s steps (engine\src\devtools\import-files-check.ts, issues #411 and #353) against a made-up
// Lightroom that keeps what an import gave each photo, so the harness is known to run before it meets the real one.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aiAnswer, byStem, runImportFiles, SOURCES } from "../src/devtools/import-files-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { metadataPresetText } from "../src/library/index.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { tiff } from "./helpers/exif.js";
import { installPresets, SKY_TABLE } from "./helpers/presets-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const ok = (payload: unknown) => ({ ok: true as const, payload });
let photos: Map<string, { file: string; settings: Record<string, unknown>; copyright: string }>;
let computesAtImport: boolean;
let exportsSidecar: boolean;
const table = (digest: string) => [{ ...SKY_TABLE[0], What: "Correction", CorrectionMasks: [{ ...SKY_TABLE[0]?.CorrectionMasks[0], ...(digest ? { MaskDigest: digest } : {}) }] }];

afterEach(() => void vi.unstubAllEnvs());
beforeEach(() => {
  vi.stubEnv("APPDATA", tmp);
  const dir = path.join(tmp, "Adobe", "Lightroom", "Metadata Presets");
  mkdirSync(dir, { recursive: true });
  const { text } = metadataPresetText("AVG check", { copyright: "AVG check" });
  writeFileSync(path.join(dir, "AVG check.lrtemplate"), text);
  const id = /uuid = "([^"]+)"/.exec(text)?.[1];
  photos = new Map();
  [computesAtImport, exportsSidecar] = [true, true];
  const { presets } = installPresets();
  presets.push(
    { name: "Punch", folder: "Color", scope: "lightroom", uuid: "U-PUNCH", settings: { ProcessVersion: "15.4", Contrast2012: 20, Vibrance: 10 } },
    { name: "Flat", folder: "Tone", scope: "lightroom", uuid: "U-FLAT", settings: { ProcessVersion: "15.4", Contrast2012: -20, Vibrance: -10 } },
  );
  plugin.handlers.set("list_metadata_presets", () => ok({ presets: [{ name: "AVG check", id }] }));
  const imports = plugin.handlers.get("import_photo")!;
  plugin.handlers.set("import_photo", async (p, id) => {
    const r = await imports(p, id);
    const made = (r as { payload?: { uuid: string; status: string } }).payload;
    if (made?.status !== "imported") return r;
    const file = String(p["path"]);
    const preset = presets.find((x) => x.uuid === p["develop_preset"])?.settings ?? {};
    const ai = preset["MaskGroupBasedCorrections"] !== undefined;
    photos.set(made.uuid, { file, copyright: p["metadata_preset"] ? "AVG check" : "", settings: { ...lr.settings, Contrast2012: 0, Vibrance: 0, ...preset, ...(ai ? { MaskGroupBasedCorrections: table(computesAtImport ? "D" : "") } : /-[ab]\.NEF$/.test(file) ? { MaskGroupBasedCorrections: table("X") } : {}) } });
    return r;
  });
  plugin.handlers.set("get_settings", (p) => ok({ uuid: p["photo_uuid"], settings: photos.get(String(p["photo_uuid"]))!.settings }));
  plugin.handlers.set("get_metadata", (p) => ok({ uuid: p["photo_uuid"], filename: "a.NEF", copyright: photos.get(String(p["photo_uuid"]))!.copyright }));
  plugin.handlers.set("ai_status", (p) => ok({ supported: { lock: true, needs_update: true, details: true }, photos: (p["photo_uuids"] as string[]).map((uuid) => ({ uuid, found: true, needs_update: false })), ms: 1 }));
  let n = 0;
  plugin.handlers.set("export_photo", async (p) => {
    const photo = photos.get(String(p["photo_uuid"]))!;
    const dir = path.join(tmp, "out", `req-${++n}`);
    mkdirSync(dir, { recursive: true });
    const base = path.join(dir, path.basename(photo.file, ".NEF"));
    const files = p["format"] === "original" ? [`${base}.NEF`, ...(exportsSidecar ? [`${base}.xmp`] : [])] : [`${base}.jpg`];
    const masked = JSON.stringify(photo.settings["MaskGroupBasedCorrections"] ?? "").includes('"D"');
    for (const f of files) writeFileSync(f, f.endsWith(".jpg") ? await sharp({ create: { width: 60, height: 40, channels: 3, background: masked ? "#606060" : "#303030" } }).jpeg().toBuffer() : "x");
    return ok({ uuid: p["photo_uuid"], filename: "a.NEF", dir, files, ...(p["remove_location"] === true ? { remove_location: true } : {}), export_ms: 1 });
  });
});

async function run(over: { tools?: Tools } = {}): Promise<Step[]> {
  const [fixtures, dir] = [path.join(tmp, "fixtures"), path.join(tmp, "work")];
  for (const d of [fixtures, dir]) mkdirSync(d, { recursive: true });
  for (const [i, f] of SOURCES.entries()) writeFileSync(path.join(fixtures, f), f.endsWith(".NEF") ? tiff(true, `2026:09:0${i + 1} 11:12:07`) : f);
  const tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, exportDir: path.join(tmp, "out"), engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  // lr_update_ai_settings has tests of its own; here it is what gives the masks their digest.
  const stand = new Proxy(tools, { get: (t, k) => (k === "call" ? async (_fn: unknown, args: { uuids: string[] }) => (args.uuids.forEach((u) => (photos.get(u)!.settings["MaskGroupBasedCorrections"] = table("D"))), { json: { photos: [] } }) : Reflect.get(t, k)) });
  const steps: Step[] = [];
  await runImportFiles({ tools: over.tools ?? stand, client, map, say: () => undefined, steps, fixtures, dir, run: "AVGIF-1", waitMs: 0 });
  return steps;
}
const wrong = (s: Step[]) => s.map((x) => (x.detail as { wrong?: string[] }).wrong ?? [String(x.detail)]);
const answer = (s: Step[]) => (s.at(-1)?.detail as { seen: { answer: string } }).seen.answer;

it.each([[true, "yes"], [false, "no"]])("runs to its end; masks computed at import: %s", async (at, expected) => {
  computesAtImport = at;
  const s = await run();
  expect(s.filter((x) => !x.ok)).toEqual([]);
  expect(s).toHaveLength(5);
  expect(answer(s)).toBe(expected);
}, 30_000);

it("does not pass an export that wrote no sidecar, nor anything when every tool fails", async () => {
  exportsSidecar = false;
  expect(wrong(await run())[1]).toContain("Lightroom wrote a raw with a sidecar");
}, 30_000);

it("passes nothing when every tool fails", async () => {
  const s = await run({ tools: {} as Tools });
  expect(s.length).toBeGreaterThan(2);
  expect(s.filter((x) => x.ok)).toEqual([]);
}, 30_000);

it("says yes or no only when digests and pictures agree", () => {
  expect([aiAnswer(["D"], 5, 0.1), aiAnswer([""], 5, 4), aiAnswer([""], 5, 0.1, ["D"])]).toEqual(["yes", "no", "no"]); // the last: the export computed them
  expect([aiAnswer([], 5, 0), aiAnswer(["D"], 0.1, 0), aiAnswer(["D"], 5, 4), aiAnswer([""], 5, 0.1), aiAnswer([""], 5, 0.1, [""]), aiAnswer(["D", ""], 5, 4)]).toEqual(Array(6).fill("unclear"));
  expect(byStem(["a.NEF", "a.acr", "a.xmp", "a-2.nef"])).toEqual({ a: [".acr", ".nef", ".xmp"], "a-2": [".nef"] });
});
