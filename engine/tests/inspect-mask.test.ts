// lr_inspect_mask (issue #400, src/mcp/tools-inspect-mask.ts) against the simulated Lightroom, with an export that
// draws a dark round subject on a light ground and applies each shown mask's exposure inside that mask's own shape.

import { mkdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import type { LeftBehind } from "../src/mcp/compare-copies.js";
import { Tools, toToolError, type ToolError } from "../src/mcp/index.js";
import { inspectMask, type InspectMaskArgs } from "../src/mcp/tools-inspect-mask.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { AI_KINDS, MASK_TABLE_KEY, type Correction, type MaskKind } from "../src/params/index.js";
import { newCorrection } from "../src/params/mask-ops.js";
import { WHOLE_PHOTO } from "../src/params/mask-xray.js";
import { PreviewService } from "../src/preview/index.js";
import { addCopy, installCompare, refusal } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const TIMING = { writeMs: 2000, lateMs: 400, pollMs: 20 };
const W = 480;
const H = 320;
const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const disc = (r: number) => (x: number, y: number): number => clamp((r - Math.hypot(x - 240, y - 160)) / 3 + 0.5);
/** Each mask's shape, by its name. */
const shapes: Record<string, (x: number, y: number) => number> = { small: disc(76), exact: disc(80), nothing: () => 0, other: (x) => (x < 100 ? 1 : 0), [WHOLE_PHOTO]: () => 1 };

/** The photo's level at a place: a dark round subject on a light ground. */
let scene = (x: number, y: number): number => 200 - 130 * disc(80)(x, y);

let tools: Tools;
let user: string;
let original: string;

const masks = (sdk: Record<string, unknown>): Correction[] => { const t = sdk[MASK_TABLE_KEY]; return Array.isArray(t) ? (t as Correction[]) : []; };
async function draw(settings: Record<string, unknown>, file: string): Promise<void> {
  const shown = masks(settings).filter((m) => m["CorrectionActive"] !== false).map((m) => ({ ev: Number(m["LocalExposure2012"] ?? 0) * 4 * Number(m["CorrectionAmount"] ?? 1), at: shapes[String(m["CorrectionName"])]! }));
  const out = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const [x, y] = [i % W, Math.floor(i / W)];
    // A mask's exposure moves dark places less than the photo's own Exposure would.
    const local = shown.reduce((s, m) => s + m.ev * m.at(x, y), 0) * (0.6 + (0.4 * scene(x, y)) / 255);
    const level = (scene(x, y) / 255) ** 2.2 * 2 ** (Number(settings["Exposure2012"]) + local);
    out.fill(Math.round(255 * Math.min(1, level) ** (1 / 2.2)), i * 3, i * 3 + 3);
  }
  await sharp(out, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 90 }).toFile(file);
}
const mask = (name: string, kind: MaskKind = "radial", extra: Record<string, unknown> = {}): Correction =>
  ({ ...newCorrection(kind, name, kind === "radial" ? { left: 0.3, top: 0.2, right: 0.7, bottom: 0.8 } : {}, null, { LocalExposure2012: 0.25, LocalSaturation: 0.4 }, []), ...extra }) as Correction;
const put = (...list: Correction[]): void => {
  lr.settings[MASK_TABLE_KEY] = list;
  original = JSON.stringify(lr.settings);
};
const inspect = (args: Partial<InspectMaskArgs> = {}): Promise<ToolOutput> => tools.call((ctx, a: InspectMaskArgs) => inspectMask(ctx, a, TIMING), { uuid: lr.uuid, ...args });
const fails = (p: Promise<ToolOutput>): Promise<ToolError> => p.then(() => { throw new Error("expected the call to fail"); }, toToolError);
const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
/** The user's own copy is there, nothing of ours is, and the photo was never written. */
const clean = (): void => {
  expect([...lr.copies.keys()]).toEqual([user]);
  expect(JSON.stringify(lr.settings)).toBe(original);
  expect(sent("apply_settings").map((p) => p["photo_uuid"])).not.toContain(lr.uuid);
};

beforeEach(() => {
  installCompare(plugin, lr);
  lr.settings["Exposure2012"] = 0;
  user = addCopy(lr, "Copy 1");
  plugin.handlers.set("export_preview", async (p, id) => {
    const dir = path.join(lr.previewDir, id);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "x.jpg");
    await draw(lr.settingsOf(String(p["photo_uuid"] ?? lr.uuid)), file);
    return { ok: true, payload: { uuid: p["photo_uuid"] ?? lr.uuid, path: file, export_ms: 1 } };
  });
  tools = new Tools({
    client, map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: (ms) => client.waitConnected(ms ?? 2000).then(() => undefined),
  });
});

describe("lr_inspect_mask", () => {
  it("measures the only mask, finds the rim it leaves, and changes nothing", async () => {
    put(mask("small", "radial", { LocalExposure2012: 0.4 }));
    const out = await inspect();
    const area = (Math.PI * 76 ** 2) / (W * H) * 100;
    expect(out.json).toMatchObject({ ok: true, empty: false, selection_restored: true, mask: { name: "small", kind: "radial" }, edge: { checked: true, verdict: "halo", spill: null } });
    expect(Math.abs((out.json["shape"] as { covered_pct: number }).covered_pct - area)).toBeLessThan(1);
    expect((out.json["edge"] as { fixes: string[] }).fixes[0]).toMatch(/rim about \d px wide keeps its old look\. Sliders at about \d+ % of their values make it weaker.*check again.*geometry/);
    expect(out.json["left_behind"]).toBeUndefined();
    expect((await sharp(out.image).metadata()).width).toBeGreaterThan(900);
    clean();
  });

  it("does not call a rim one cannot see a fault (Jim's session, 2026-12-29)", async () => {
    put(mask("small", "radial", { LocalExposure2012: 0.25 }));
    const out = await inspect();
    const edge = out.json["edge"] as { verdict: string; note: string; fixes?: string[]; halo: { visible: number; noticeable: boolean } };
    expect(edge).toMatchObject({ verdict: "clean to the eye", note: expect.stringMatching(/halo \d px.*Leave the mask as it is/), halo: { noticeable: false } });
    expect(edge.halo.visible).toBeLessThan(10);
    expect(edge.fixes).toBeUndefined();
    clean();
  });

  it("looks at the mask asked for, without the others and its own adjustments", async () => {
    const wanted = mask("exact");
    put(mask("other"), wanted);
    const several = await fails(inspect());
    expect(several.code).toBe("INVALID_ARGUMENTS");
    expect((several.details as { masks: unknown[] }).masks).toHaveLength(2);
    const out = await inspect({ mask_id: String(wanted["CorrectionID"]) });
    expect(out.json).toMatchObject({ edge: { checked: true, verdict: "clean" } });
    expect((out.json["shape"] as { box: { x: number } }).box.x).toBeCloseTo(160 / W, 1);
    const alone = sent("apply_settings").map((p) => masks(p["settings"] as Record<string, unknown>)).find((t) => t[1]?.["LocalExposure2012"] === -1)!;
    expect(alone.map((m) => m["CorrectionActive"])).toEqual([false, true]);
    expect(alone[1]).toMatchObject({ LocalSaturation: 0, CorrectionAmount: 1, CorrectionID: wanted["CorrectionID"] });
    clean();
  });

  it("says that a mask is empty, hidden, or not to be edge-checked", async () => {
    put(mask("nothing"));
    expect((await inspect()).json).toMatchObject({ empty: true, shape: { covered_pct: 0, box: null }, edge: { checked: false, reason: expect.stringMatching(/no edge to check/) } });
    put(mask("small", "radial", { CorrectionActive: false }));
    expect((await inspect()).json).toMatchObject({ empty: false, edge: { checked: false, reason: expect.stringMatching(/hidden/) } });
    expect((await inspect({ check_edge: false })).json["edge"]).toBeUndefined();
    clean();
  });

  it("does not call a mask empty where the photo is too dark to tell, and refuses a black one", async () => {
    put(mask("nothing"));
    const measure = scene;
    scene = (x, y) => (x < 120 ? 0 : measure(x, y));
    expect((await inspect()).json).toMatchObject({ empty: null, empty_note: expect.stringMatching(/may lie there/) });
    scene = () => 0;
    expect((await fails(inspect())).code).toBe("MASK_NOT_MEASURED");
    scene = measure;
    clean();
  });

  it("tells an inverted radial's edge to move the other way", async () => {
    shapes["outside"] = (x, y) => 1 - disc(84)(x, y);
    const inverted = mask("outside");
    (inverted["CorrectionMasks"] as Array<Record<string, unknown>>)[0]!["MaskInverted"] = true;
    (inverted["CorrectionMasks"] as Array<Record<string, unknown>>)[0]!["Flipped"] = false; // as Lightroom stores it
    put(inverted);
    const out = await inspect();
    expect(out.json).toMatchObject({ edge: { verdict: "halo" } });
    expect((out.json["edge"] as { fixes: string[] }).fixes[0]).toMatch(/move its edge in with/);
  });

  it("refuses before any copy: no masks, an unknown id, an AI mask without a result, an open session", async () => {
    const code = async (args: Partial<InspectMaskArgs> = {}): Promise<string> => (await fails(inspect(args))).code;
    put();
    expect(await code()).toBe("MASK_NOT_FOUND");
    put(mask("small"));
    expect(await code({ mask_id: "none" })).toBe("MASK_NOT_FOUND");
    put(mask("small", Object.keys(AI_KINDS).find((k) => k === "sky") as MaskKind));
    expect(await fails(inspect())).toMatchObject({ code: "AI_MASK_UNFINISHED", message: expect.stringMatching(/found nothing/) });
    put(mask("small"));
    await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    expect(await code()).toBe("SESSION_ALREADY_ACTIVE");
    expect(sent("copy_photo")).toEqual([]);
  });

  it("removes the copy when a step fails, and names it when that fails too", async () => {
    put(mask("small"));
    const real = plugin.handlers.get("apply_settings")!;
    let n = 0;
    plugin.handlers.set("apply_settings", (p, id) => (++n === 3 ? refusal("write_failed", "no") : real(p, id)));
    expect((await fails(inspect())).message).toMatch(/The photo itself was not changed/);
    clean();
    n = 0;
    plugin.handlers.set("remove_photos", () => refusal("remove_failed", "no"));
    const e = await fails(inspect());
    const left = (e.details as { left_behind: LeftBehind[] }).left_behind;
    expect(left).toHaveLength(1);
    expect(left[0]!.copy_name).toMatch(/^AVG xray [0-9a-f]{8} 1$/);
    expect(e.message).toMatch(/tell the user first/);
  });

  it("does not trust a copy whose AI mask Lightroom computed again", async () => {
    const sky = mask("exact", "sky");
    (sky["CorrectionMasks"] as Array<Record<string, unknown>>)[0]!["MaskDigest"] = "A";
    put(sky);
    expect((await inspect()).json).toMatchObject({ empty: false, mask: { kind: "sky" } });
    const copy = plugin.handlers.get("copy_photo")!;
    plugin.handlers.set("copy_photo", async (p, id) => {
      const r = await copy(p, id);
      const made = [...lr.copies.values()].at(-1)!;
      (masks(made.settings)[0]!["CorrectionMasks"] as Array<Record<string, unknown>>)[0]!["MaskDigest"] = "B";
      return r;
    });
    expect((await fails(inspect())).code).toBe("COPY_DIFFERS");
    clean();
  });

  it("gives a gradient the same strength on dark and bright places, and never moves the photo's Exposure", async () => {
    shapes["ramp"] = (_x, y) => clamp((y - 96) / 128);
    put(mask("ramp"));
    const shape = (await inspect()).json["shape"] as { covered_pct: number; full_pct: number };
    expect(Math.abs(shape.covered_pct - 68)).toBeLessThan(1.5);
    expect(Math.abs(shape.full_pct - 32)).toBeLessThan(1.5);
    expect(sent("apply_settings").every((p) => !("Exposure2012" in (p["settings"] as object)))).toBe(true);
  });

  it("pushes a dark photo up", async () => {
    const measure = scene;
    scene = (x, y) => measure(x, y) / 6;
    put(mask("small"));
    expect((await inspect()).json).toMatchObject({ empty: false });
    expect(sent("apply_settings").some((p) => masks(p["settings"] as Record<string, unknown>).some((m) => m["LocalExposure2012"] === 0.75))).toBe(true);
    scene = measure;
  });
});
