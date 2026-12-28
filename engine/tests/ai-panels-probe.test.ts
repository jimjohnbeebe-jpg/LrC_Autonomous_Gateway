// `npm run ai-panels:probe` (ai-panels-probe.ts, ai-panels-cases.ts; issues #355, #356) against a made-up Lightroom that
// behaves as the report predicts, then with one thing otherwise. It says nothing about Lightroom itself.

import { mkdirSync, mkdtempSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, expect, it } from "vitest";
import { runCases, type Uuids } from "../src/devtools/ai-panels-cases.js";
import { headline, type Rig } from "../src/devtools/ai-panels-probe.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { cropFrame, readTable, summarize } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { addCopy, installCompare } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, userDir, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

type State = Record<string, unknown>;
type Wrong = "crop" | "toggle" | "denoise" | "picture" | "raise" | "amount";
let rig: Rig;
let uuids: Uuids;
let panels: Map<string, { enhance: State; reflection: State }>;
let wrong: Wrong | undefined;
let renders = 0;
/** The photo whose Remove panel is open: the panel reads only then. */
let panelOf: string | undefined;

const of = (uuid: string) => {
  if (!panels.has(uuid)) panels.set(uuid, { enhance: { rawDetailsState: false, denoiseState: false, superResState: false }, reflection: { checkboxState: false, amount: 100, quality: "preview", isSupported: true } });
  return panels.get(uuid)!;
};
const store = (uuid: string): void => {
  const { checkboxState: on, amount } = of(uuid).reflection;
  Object.assign(lr.settingsOf(uuid), { Stored: JSON.stringify(of(uuid)), FilterList: on === true ? { Filters: [{ Name: "Reflections", Images: [{ BlendParams: [wrong === "amount" ? "1/1" : `${Number(amount)}/100`] }] }] } : [] });
};
const crop = (uuid: string) => {
  const s = lr.settingsOf(uuid);
  return { w: Number(s["CropRight"]) - Number(s["CropLeft"]), h: Number(s["CropBottom"]) - Number(s["CropTop"]) };
};
const pixels = (uuid: string) => {
  const k = of(uuid).enhance["superResState"] === true ? 2 : 1;
  return { width: 6000 * k, height: 4000 * k };
};

/** A flat picture of the crop's shape, its level following the reflection state, with the photo's radial as a bright spot. */
async function draw(uuid: string, long: number): Promise<Buffer> {
  const { w, h } = crop(uuid);
  const [width, height] = [long, Math.round((long * 4000 * h) / (6000 * w))];
  const { checkboxState, amount, quality } = of(uuid).reflection;
  const level = (checkboxState === true ? 70 + Number(amount) / 2 + ["preview", "standard", "best"].indexOf(String(quality)) * 15 : 60) + (wrong === "picture" ? (renders++ % 2) * 10 : 0);
  const frame = cropFrame(lr.settingsOf(uuid), null);
  const g = readTable(lr.settingsOf(uuid)).map((e) => summarize(e, frame).geometry as { left: number; top: number; right: number; bottom: number } | undefined)[0];
  const spot = g ? `<ellipse cx="${((g.left + g.right) / 2) * width}" cy="${((g.top + g.bottom) / 2) * height}" rx="${((g.right - g.left) / 2) * width}" ry="${((g.bottom - g.top) / 2) * height}" fill="rgb(180,180,180)"/>` : "";
  return sharp({ create: { width, height, channels: 3, background: { r: level, g: level, b: level } } }).composite([{ input: Buffer.from(`<svg width="${width}" height="${height}">${spot}</svg>`) }]).jpeg({ quality: 95 }).toBuffer();
}

beforeEach(() => {
  installCompare(plugin, lr);
  Object.assign(lr.settings, { CropLeft: 0, CropTop: 0, CropRight: 1, CropBottom: 1, CropAngle: 0 });
  [panels, wrong, renders, panelOf] = [new Map(), undefined, 0, undefined];
  const ok = (payload: unknown) => ({ ok: true as const, payload });
  plugin.handlers.set("enhance_probe", (p) => {
    const uuid = String(p["photo_uuid"]);
    const [a, s] = [p["act"] as State | undefined, of(uuid)];
    if (a && wrong === "raise") return { ok: false, error: { code: "target_mismatch", message: "the photo is not the active one", recoverable: false } };
    if (a?.["call"] === "remove_panel") panelOf = uuid;
    if (a?.["call"] === "enhance") {
      s.enhance[`${String(a["name"])}State`] = a["value"];
      if (wrong === "denoise" && a["name"] === "superRes" && a["value"] === true) s.enhance["denoiseState"] = false;
      if (wrong === "crop" && a["name"] === "superRes" && a["value"] === true) lr.settingsOf(uuid)["CropLeft"] = 0.12;
    } else if (a?.["call"] === "reflection") Object.assign(s.reflection, { checkboxState: s.reflection["checkboxState"] !== true, amount: a["amount"], quality: a["quality"] });
    else if (a?.["call"] === "reflection_amount") s.reflection["amount"] = a["amount"];
    else if (a?.["call"] === "reflection_quality") s.reflection["quality"] = a["quality"];
    if (a) store(uuid);
    return ok({ uuid, enhance: { ...s.enhance }, ...(panelOf === uuid ? { reflection: { ...s.reflection }, tool: "dust" } : { reflection_error: "it gave nil", tool: "loupe" }), ...(a ? { call_ms: 5 } : {}) });
  });
  plugin.handlers.set("ai_status", (p) => ok({ supported: { lock: true, needs_update: true, details: true }, photos: (p["photo_uuids"] as string[]).map((uuid) => ({ uuid, found: true, available: true, needs_update: false, edits: [] })), ms: 1 }));
  plugin.handlers.set("get_context", (p) => {
    const uuid = String(p["photo_uuid"]);
    const [{ width, height }, { w, h }] = [pixels(uuid), crop(uuid)];
    return ok({ uuid, local_id: 1, lrc_version: "16.1", width, height, cropped_dimensions: { width: Math.round(width * w), height: Math.round(height * h) } });
  });
  plugin.handlers.set("export_preview", async (p, id) => {
    const dir = path.join(lr.previewDir, id);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "a.jpg");
    await sharp(await draw(String(p["photo_uuid"]), Number(p["long_edge"]))).toFile(file);
    return ok({ uuid: p["photo_uuid"], path: file, export_ms: 1 });
  });
  plugin.handlers.set("export_photo", async (p) => {
    const uuid = String(p["photo_uuid"]);
    const dir = mkdtempSync(path.join(tmp, "full-"));
    const file = path.join(dir, "a.jpg");
    const long = Math.round((pixels(uuid).width * crop(uuid).w) / 10); // a tenth, to be quick
    await sharp(await draw(uuid, long)).toFile(file);
    return ok({ uuid, dir, files: [file], export_ms: 1 });
  });
  plugin.handlers.set("set_reflection_removal", (p) => {
    const uuid = String(p["photo_uuid"]);
    const s = of(uuid);
    const read = () => ({ on: s.reflection["checkboxState"], amount: s.reflection["amount"], quality: s.reflection["quality"], supported: true });
    const before = read();
    if (before.on === p["active"] && wrong !== "toggle" && ["amount", "quality"].every((k) => p[k] === undefined || p[k] === s.reflection[k])) return ok({ uuid, status: "unchanged", read_back: lr.settingsOf(uuid), ms: 1, before, after: before });
    Object.assign(s.reflection, { checkboxState: wrong === "toggle" ? !before.on : p["active"] }, p["amount"] === undefined ? {} : { amount: p["amount"] }, p["quality"] === undefined ? {} : { quality: p["quality"] });
    store(uuid);
    return ok({ uuid, status: "applied", read_back: lr.settingsOf(uuid), ms: 1, before, after: read() });
  });
  const previews = new PreviewService(client, { previewDir: path.join(tmp, "previews") });
  const tools = new Tools({ client, map, previews, intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  rig = { client, previews, map, tools, out: mkdtempSync(path.join(tmp, "out-")), stamp: "t", say: () => undefined, rows: [], pace: { poll: 1, quiet: 5, cap: 60_000, again: 0, settle: 0, until: 50 } };
  uuids = { reflection: addCopy(lr, "a"), tool: addCopy(lr, "b"), combine: addCopy(lr, "c"), size: addCopy(lr, "d"), jpeg: addCopy(lr, "e") };
});

const different = () => rig.rows.filter((r) => r.ok === false).map((r) => `${r.case}: ${r.step}`);

it("answers every question as predicted when Lightroom does", async () => {
  const stopped = await runCases(rig, uuids);
  expect(stopped).toEqual([]);
  expect(different()).toEqual([]);
  expect(headline(rig.rows, stopped)).toEqual({ worked: true, line: "WORKED: every case ran to its end. All predictions held." });
  expect(rig.rows.filter((r) => r.ok === null)).toHaveLength(4);
  expect(rig.rows[0]!.seen).toMatchObject({ reflection: null, reflection_error: "it gave nil" });
  const acted = rig.rows.find((r) => r.step === "on, 100, preview")!.seen as { changes: Array<{ signal: string }>; settings_changed: string[] };
  expect(acted.changes.map((c) => c.signal)).toEqual(["reflection", "settings"]);
  expect(acted.settings_changed).toEqual(expect.arrayContaining(["FilterList"]));
}, 60_000);

it("runs only the parts on Reflection Removal when asked, and names an amount the panel shows but Lightroom did not store", async () => {
  wrong = "amount";
  expect(await runCases(rig, uuids, true)).toEqual([]);
  expect(new Set(rig.rows.map((r) => r.case))).toEqual(new Set(["reflection", "tool"]));
  expect(different()).toEqual(expect.arrayContaining(["reflection: amount 40"]));
  expect(different()).not.toContain("reflection: on, 100, preview");
}, 60_000);

it.each<[Wrong, string[]]>([
  ["crop", ["size: crop keys"]],
  ["denoise", ["combine: Super Resolution on top", "combine: Super Resolution off", "combine: Denoise off"]],
])("names what differs (%s) and still says WORKED", async (how, steps) => {
  wrong = how;
  const stopped = await runCases(rig, uuids);
  expect(different()).toEqual(expect.arrayContaining(steps));
  expect(headline(rig.rows, stopped)).toMatchObject({ worked: true, line: expect.stringMatching(/^WORKED: .* differ from the prediction/) });
}, 60_000);

it("says the picture still changed after the signals went quiet", async () => {
  wrong = "picture";
  await runCases(rig, uuids);
  expect(different()).toContain("reflection: on, 100, preview, finished");
}, 60_000);

it("is FAILED when the tool only toggles, and when a case stops early, the others still run", async () => {
  wrong = "toggle";
  expect(headline(rig.rows, await runCases(rig, uuids)).line).toMatch(/^FAILED: the tool did not do as asked in \d step\(s\)/);
  rig.rows.length = 0;
  wrong = "raise";
  const stopped = await runCases(rig, uuids);
  expect(stopped.map((s) => s.split(":")[0])).toEqual(["reflection", "combine", "size"]);
  expect(headline(rig.rows, stopped)).toMatchObject({ worked: false, line: expect.stringMatching(/^FAILED: 3 case\(s\) stopped early/) });
}, 60_000);
