// Issue #363: lr_crop outside a session (mcp\tools-crop.ts) on the simulated Lightroom.

import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/index.js";
import { SESSION_DEFS } from "../src/mcp/defs-session.js";
import { cropPhotos, type CropPhotosArgs } from "../src/mcp/tools-crop.js";
import { installCompare } from "./helpers/compare-sim.js";
import { addCopy, clean, client, lr, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
beforeEach(() => {
  clean();
  installCompare(plugin, lr);
});

type Row = Record<string, unknown> & { status: string; crop: { before: { aspect: number }; after: { aspect: number; box: { x: number; y: number; w: number; h: number } } } };
const go = async (args: CropPhotosArgs) => tools.call(cropPhotos, args);
const rows = async (args: CropPhotosArgs) => (await go(args)).json["photos"] as Row[];
const crop = SESSION_DEFS.find((d) => d.name === "lr_crop")!;
const accepts = (args: unknown): boolean => crop.schema.safeParse(args).success;

describe("many photos", () => {
  it("crops each to the shape, snapshots first, and says unchanged the second time", async () => {
    const uuids = [lr.uuid, addCopy(1, { orientation: "BC" })];
    const got = await rows({ uuids, aspect: "4:5" });
    expect(got.map((r) => r.status)).toEqual(["cropped", "cropped"]);
    for (const r of got) {
      expect(r.crop.after.aspect).toBeCloseTo(0.8, 4);
      expect(r["snapshot"]).toMatchObject({ name: expect.stringMatching(/^AVG pre-crop /) });
      expect(Object.keys(r["changed"] as object)).toContain("crop");
    }
    expect((await rows({ uuids, aspect: "4:5" })).map((r) => r.status)).toEqual(["unchanged", "unchanged"]);
    expect(sent("set_develop_settings")).toHaveLength(2);
  });

  it("puts the crop around each photo's subject, inside what it shows now, and says when it is cut", async () => {
    const other = addCopy(1);
    const got = await rows({ aspect: "1:1", items: [{ uuid: lr.uuid, subject: { x: 0.8, y: 0.2, w: 0.15, h: 0.5 } }, { uuid: other, subject: { x: 0, y: 0, w: 1, h: 1 } }] });
    expect(got[0]!.crop.after.box.x + got[0]!.crop.after.box.w).toBeCloseTo(0.97, 4);
    expect(got[0]).not.toHaveProperty("warnings");
    expect(got[1]!["warnings"]).toEqual([expect.stringMatching(/cuts the subject.*3:2/)]);
  });

  it("refuses a mirrored photo and crops the others", async () => {
    const mirrored = addCopy(1, { orientation: "BA" });
    const { json } = await go({ uuids: [mirrored, lr.uuid], aspect: "1:1" });
    expect(json["failed"]).toEqual([expect.objectContaining({ uuid: mirrored, message: expect.stringMatching(/mirrored/) })]);
    expect((json["photos"] as Row[]).map((r) => [r["uuid"], r.status])).toEqual([[lr.uuid, "cropped"]]);
  });

  it("puts a photo back when Lightroom did not take the crop", async () => {
    const real = plugin.handlers.get("set_develop_settings")!;
    plugin.handlers.set("set_develop_settings", (p, id) => real({ ...p, settings: { ...(p["settings"] as object), CropLeft: 0.4 } }, id));
    const [r] = await rows({ uuids: [lr.uuid], aspect: "1:1" });
    expect(r!.status).toBe("not_taken");
    expect(sent("apply_snapshot")).toHaveLength(1);
    expect(r!.crop.after).toEqual(r!.crop.before);
  });

  it("keeps the result and the snapshot of a crop whose picture failed (Greptile, PR #457)", async () => {
    plugin.handlers.set("export_preview", () => ({ ok: false, error: { code: "export_failed", message: "disk full", recoverable: true } }));
    const { json } = await go({ uuids: [lr.uuid], aspect: "1:1", return_image: "after" });
    expect(json["failed"]).toEqual([]);
    expect((json["photos"] as Row[])[0]).toMatchObject({ status: "cropped", snapshot: { id: expect.any(String) }, preview_error: expect.stringContaining("disk full") });
  });

  it("resets, and gives one sheet when asked", async () => {
    await rows({ uuids: [lr.uuid], aspect: "1:1" });
    const out = await go({ uuids: [lr.uuid], reset: true, return_image: "after" });
    expect((out.json["photos"] as Row[])[0]!.crop.after.box).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect((await sharp(out.image!).metadata()).format).toBe("jpeg");
  });
});

describe("choices", () => {
  const args: CropPhotosArgs = { items: [{ uuid: "", subject: { x: 0.8, y: 0.3, w: 0.15, h: 0.4 } }], choices: ["4:5", "1:1", "16:9"] };
  const on = (more: Partial<CropPhotosArgs> = {}) => go({ ...args, items: [{ ...args.items![0]!, uuid: lr.uuid }], ...more });
  const written = () => plugin.received.filter((r) => /^(set_|apply_|copy_|create_)/.test(r.name)).map((r) => r.name);

  it("shows each shape and writes nothing", async () => {
    const before = structuredClone(lr.settings);
    const { json, image } = await on();
    expect((json["choices"] as Array<{ crop: { aspect: number } }>).map((c) => c.crop.aspect)).toEqual([0.8, 1, 16 / 9].map((v) => expect.closeTo(v, 3)));
    expect(image).toBeDefined();
    expect(written()).toEqual([]);
    expect(lr.settings).toEqual(before);
  });

  /** As on Jim's photo (2026-12-29), the subject fits 4:5 and 1:1, and is too tall for 16:9. */
  const tall = (h = 0.88): Partial<CropPhotosArgs> => ({ items: [{ uuid: lr.uuid, subject: { x: 0.35, y: 0.05, w: 0.3, h } }] });
  it("marks a shape that cuts the subject, and shows the widest one that keeps it whole beside it", async () => {
    const { json, image } = await on(tall(0.7));
    const got = json["choices"] as Array<Record<string, unknown> & { aspect: string }>;
    expect(got.map((c) => [c.aspect, c["subject_cut"], c["instead"]])).toEqual([["4:5", false, undefined], ["1:1", false, undefined], ["16:9", false, undefined]]);
    const wide = await on(tall());
    const rows = wide.json["choices"] as Array<Record<string, unknown> & { aspect: string }>;
    expect(rows.map((c) => [c.aspect, c["subject_cut"]])).toEqual([["4:5", false], ["1:1", false], ["16:9", true], ["16:10", false]]);
    expect(rows[2]).toMatchObject({ instead: "16:10", warning: expect.stringMatching(/cuts the subject.*16:10/) });
    expect(rows[3]!["added"]).toMatch(/in place of 16:9/);
    expect(wide.json["next"]).toMatch(/never recommend it/);
    expect(json["next"]).not.toMatch(/recommend/);
    const red = async (jpeg: Buffer): Promise<number> => {
      const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
      let n = 0;
      for (let i = 0; i < data.length; i += info.channels) if (data[i]! > 180 && data[i + 1]! < 60 && data[i + 2]! < 60) n++;
      return n;
    };
    expect(await red(wide.image!)).toBeGreaterThan(2000);
    expect(await red(image!)).toBe(0);
    expect(wide.json["next"]).toMatch(/white box.*hair and chin/);
    expect(written()).toEqual([]);
  });

  it("makes copies of the shapes asked for only, and warns of one that cuts", async () => {
    const kept = (await on({ ...tall(), choices: ["16:9"], keep: true })).json["choices"] as Array<Record<string, unknown>>;
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ aspect: "16:9", copy: { status: "kept" }, warning: expect.stringContaining("cuts the subject") });
  });

  it("keeps each shape as a named copy, cropped as shown, and leaves the photo alone", async () => {
    const before = structuredClone(lr.settings);
    const kept = (await on({ choices: ["4:5", "1:1"], keep: true })).json["choices"] as Array<{ copy: { status: string; uuid: string; copy_name: string } }>;
    expect(kept.map((c) => [c.copy.status, c.copy.copy_name])).toEqual([["kept", "AVG 4:5"], ["kept", "AVG 1:1"]]);
    expect(lr.copies.get(kept[1]!.copy.uuid)!.settings["CropLeft"]).toBeGreaterThan(0.2);
    expect(lr.settings).toEqual(before);
  });

  it.each(["copy_photo", "apply_settings"] as const)("stops when Lightroom does not answer %s, and says that copy may still come (Greptile, PR #457)", async (command) => {
    const real = client.request.bind(client);
    let calls = 0;
    const spy = vi.spyOn(client, "request").mockImplementation(((name: string, ...rest: unknown[]) =>
      name === command && ++calls === 2 ? Promise.reject(new BridgeError("timeout", "no answer", true)) : (real as (...a: unknown[]) => Promise<unknown>)(name, ...rest)) as typeof client.request);
    try {
      const { json } = await on({ keep: true });
      const copies = (json["choices"] as Array<{ copy: Record<string, unknown> }>).map((c) => c.copy);
      expect(copies.map((c) => c["status"])).toEqual(["kept", "maybe_done", "not_started"]);
      expect(copies[1]).toMatchObject({ copy_name: "AVG 1:1" });
      expect(copies[1]!["uuid"] !== undefined).toBe(command === "apply_settings");
      expect(json["next"]).toMatch(/may still appear/);
      expect(lr.copies.size).toBe(command === "copy_photo" ? 1 : 2);
    } finally {
      spy.mockRestore();
    }
  });

  it("never crops the photo itself when Lightroom hands it back as the copy, and names a copy left without its crop", async () => {
    const copy = plugin.handlers.get("copy_photo")!;
    plugin.handlers.set("copy_photo", async (p, id) => {
      const r = (await copy(p, id)) as { ok: true; payload: { copy: Record<string, unknown> } };
      return p["copy_name"] === "AVG 4:5" ? { ok: true, payload: { ...r.payload, copy: { ...r.payload.copy, uuid: lr.uuid } } } : r;
    });
    plugin.handlers.set("apply_settings", () => ({ ok: false, error: { code: "busy", message: "Lightroom is busy", recoverable: true } }));
    const kept = (await on({ choices: ["4:5", "1:1"], keep: true })).json["choices"] as Array<{ copy: Record<string, unknown> }>;
    expect(kept.map((c) => c.copy["status"])).toEqual(["failed", "failed"]);
    expect(sent("apply_settings").map((p) => p["photo_uuid"])).toEqual([kept[1]!.copy["uuid"]]);
    expect(kept[1]!.copy["note"]).toMatch(/without the crop/);
  });
});

it("takes a session's call as before, and says what does not go together", () => {
  const u = ["a"];
  const s = { x: 0, y: 0, w: 1, h: 1 };
  for (const ok of [{ rationale: "r", aspect: "1:1" }, { session_id: "s", rationale: "r", reset: true }, { uuids: u, aspect: "4:5" }, { items: [{ uuid: "a", box: s }] }, { items: [{ uuid: "a", subject: s }], aspect: "4:5" }, { uuids: u, choices: ["4:5"], keep: true }])
    expect(accepts(ok), JSON.stringify(ok)).toBe(true);
  for (const no of [{ aspect: "1:1" }, { uuids: u }, { uuids: u, items: [{ uuid: "a" }], aspect: "1:1" }, { uuids: u, session_id: "s", aspect: "1:1" }, { uuids: ["a", "b"], choices: ["1:1"] }, { uuids: u, choices: ["1:1"], angle: 3 }, { uuids: u, aspect: "1:1", keep: true }, { items: [{ uuid: "a", subject: s }] }, { rationale: "r", choices: ["1:1"] }])
    expect(accepts(no), JSON.stringify(no)).toBe(false);
});
