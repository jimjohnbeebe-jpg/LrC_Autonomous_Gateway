// lr_export_photos' `record` (GitHub issue #346): a row for every photo asked for, a file for each call of a continued run,
// nothing beside the exports, nothing overwritten, and an export that worked although its record could not be written.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeError, type CommandName } from "../src/bridge/index.js";
import { IntentLibrary } from "../src/intents/index.js";
import { exportRecordSchema, type ExportRecord } from "../src/library/index.js";
import { toToolError, type ToolError } from "../src/mcp/errors.js";
import { defaultRecordDir } from "../src/mcp/export-record.js";
import { Tools } from "../src/mcp/index.js";
import type { ExportPhotosArgs } from "../src/mcp/tools-export.js";
import { PreviewService } from "../src/preview/index.js";
import { openCatalog } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
afterEach(() => vi.restoreAllMocks());

let tools: Tools;
let records: string;
let folder: string;
beforeEach(() => {
  [records, folder] = [path.join(tmp, "records"), path.join(tmp, "out")];
  lr.files.exportDir = path.join(tmp, "exports");
  tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, exportDir: lr.files.exportDir, exportRecordDir: records, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

const load = (file: unknown): ExportRecord => exportRecordSchema.parse(JSON.parse(readFileSync(String(file), "utf8")));
const run = async (over: Partial<ExportPhotosArgs> = {}, budget?: { now: () => number; ms: number }) =>
  (await tools.exportPhotos({ uuids: ["SIM-LIB-2", "SIM-LIB-3"], folder, format: "jpeg", record: true, ...over }, budget)).json;
/** Time is up after the first photo. */
const short = () => {
  let t = 0;
  return { now: () => (t += 10), ms: 5 };
};

describe("the export record (issue #346)", () => {
  it("is not written unless asked for", async () => {
    expect(await run({ record: undefined })).not.toHaveProperty("record");
    expect(() => readdirSync(records)).toThrow();
  });

  it("goes to LrC-AVG's own folder in Documents, outside AppData", () => {
    expect(defaultRecordDir().split(path.sep).slice(-2)).toEqual(["LrC-AVG", "export-records"]);
  });

  it("has a row for each photo, also a failed one, with the size and bytes of its files", async () => {
    openCatalog(client, "D:\\Checks.lrcat");
    // A turned photo: 40 x 30 in the file, shown as 30 x 40.
    const picture = await sharp({ create: { width: 40, height: 30, channels: 3, background: "red" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const real = plugin.handlers.get("export_photo")!;
    plugin.handlers.set("export_photo", async (p, id) => {
      const r = (await real(p, id)) as { ok: boolean; payload?: { files: string[] } };
      for (const f of r.payload?.files ?? []) writeFileSync(f, picture);
      return r as never;
    });
    const out = await run({ uuids: ["SIM-LIB-3", "NOPE", "SIM-LIB-2"] });
    const r = load(out["record"]);
    expect(r).toMatchObject({ version: 1, part: 1, folder, requested: { format: "jpeg", preset: null }, engine_version: "test" });
    expect(r.catalog).toBe("D:\\Checks.lrcat");
    expect(r.photos.map((p) => [p.uuid, p.status])).toEqual([["SIM-LIB-3", "exported"], ["NOPE", "failed"], ["SIM-LIB-2", "exported"]]);
    expect(r.photos[1]).toMatchObject({ filename: null, code: "UNKNOWN_PHOTO", files: [] });
    const file = path.join(folder, "20260907-_OZ80099.jpg");
    expect(r.photos[2]).toMatchObject({ filename: expect.stringContaining("OZ80099"), files: [{ path: file, status: "written", format: "jpg", width: 30, height: 40, bytes: statSync(file).size }] });
    expect(readdirSync(folder).every((n) => n.endsWith(".jpg"))).toBe(true);
  });

  it("names a virtual copy, in the answer and the record (issue #399)", async () => {
    const real = plugin.handlers.get("export_photo")!;
    plugin.handlers.set("export_photo", async (p, id) => {
      const r = (await real(p, id)) as { payload: Record<string, unknown> };
      return { ...r, payload: { ...r.payload, ...(p["photo_uuid"] === "SIM-LIB-3" ? { copy_name: "Copy 1" } : {}) } } as never;
    });
    const out = await run();
    expect((out["exported"] as Array<{ copy_name?: string }>).map((e) => e.copy_name)).toEqual([undefined, "Copy 1"]);
    expect(load(out["record"]).photos.map((p) => p.copy_name)).toEqual([undefined, "Copy 1"]);
  });

  it("says a photo was skipped, without the size of the file that was there", async () => {
    await run();
    const r = load((await run({ on_existing: "skip" }))["record"]);
    expect(r.photos.map((p) => p.status)).toEqual(["skipped", "skipped"]);
    expect(r.photos[0]?.files[0]).toMatchObject({ status: "skipped", width: null, height: null, bytes: null });
    expect(readdirSync(records)).toHaveLength(2);
  });

  it("names the photo of a file that could not be placed", async () => {
    mkdirSync(path.join(folder, "20260907-_OZ80099.jpg", "keep"), { recursive: true });
    const r = load((await run({ uuids: ["SIM-LIB-2"], on_existing: "overwrite" }))["record"]);
    expect(r.photos[0]).toMatchObject({ filename: expect.stringContaining("OZ80099"), status: "failed", code: "MOVE_FAILED" });
  });

  it.each([false, true])("names the files a photo replaced before its placement failed; with masks of its own: %s (Greptile, PRs #435, #448)", async (masks) => {
    const real = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation((async (name: CommandName, payload: Record<string, unknown>, options?: object) => {
      const reply = (await real(name, payload as never, options)) as unknown as { dir: string; files: string[] };
      if (name !== "export_photo") return reply;
      const xmp = path.join(reply.dir, "20260907-_OZ80099.xmp");
      writeFileSync(xmp, "settings");
      const acr = path.join(reply.dir, "20260907-_OZ80099.acr");
      if (masks) writeFileSync(acr, "its own masks");
      return { ...reply, files: [...reply.files, ...(masks ? [acr] : []), xmp] };
    }) as unknown as typeof client.request);
    mkdirSync(path.join(folder, "20260907-_OZ80099.xmp", "keep"), { recursive: true }); // cannot be replaced
    writeFileSync(path.join(folder, "20260907-_OZ80099.NEF"), "old");
    writeFileSync(path.join(folder, "20260907-_OZ80099.acr"), "another photo's masks");
    const out = await run({ uuids: ["SIM-LIB-2"], format: "original", on_existing: "overwrite" });
    // The new raw is there, so the older .acr must not attach to it (Greptile, PR #445).
    if (masks) {
      expect(readFileSync(path.join(folder, "20260907-_OZ80099.acr"), "utf8")).toBe("its own masks");
      expect(existsSync(path.join(folder, "20260907-_OZ80099.acr.old"))).toBe(false);
    } else {
      expect(readFileSync(path.join(folder, "20260907-_OZ80099.acr.old"), "utf8")).toBe("another photo's masks");
      expect(JSON.stringify(out["failed"])).toContain(".acr.old");
    }
    const r = load(out["record"]);
    expect(r.photos[0]).toMatchObject({ status: "failed", code: "MOVE_FAILED" });
    expect(r.photos[0]?.files[0]).toMatchObject({ path: path.join(folder, "20260907-_OZ80099.NEF"), status: "overwritten" });
  });

  it("keeps one run over a continued export, a part for each call, also when the next call does not ask again", async () => {
    const one = await run({}, short());
    const two = await run({ uuids: one["not_yet"] as string[], done_before: 1, record: undefined });
    const [a, b] = [load(one["record"]), load(two["record"])];
    expect(a.photos.map((p) => p.status)).toEqual(["exported", "not_started"]);
    expect(b.photos.map((p) => [p.uuid, p.status])).toEqual([["SIM-LIB-3", "exported"]]);
    expect([b.run_id, a.part, b.part]).toEqual([a.run_id, 1, 2]);
    expect(load((await run())["record"]).run_id).not.toBe(a.run_id);
  });

  it("is written when Lightroom stops answering, and named in the error", async () => {
    const real = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation(((name: CommandName, payload: Record<string, unknown>, options?: object) =>
      payload["photo_uuid"] === "SIM-LIB-3" ? Promise.reject(new BridgeError("timeout", "export_photo: no response", true, "export_photo")) : real(name, payload as never, options)) as typeof client.request);
    const e: ToolError = await run({ uuids: ["SIM-LIB-2", "SIM-LIB-3", "SIM-UUID"] }).then(() => { throw new Error("did not stop"); }, toToolError);
    const details = e.details as { record: string; done: unknown[]; maybe_done: string };
    expect([e.code, details.done.length, details.maybe_done]).toEqual(["BRIDGE_TIMEOUT", 1, "SIM-LIB-3"]);
    expect(load(details.record).photos.map((p) => p.status)).toEqual(["exported", "unknown", "not_started"]);
  });

  it("keeps the catalog when the connection is lost during the export (Greptile, PR #461)", async () => {
    openCatalog(client, "D:\\Checks.lrcat");
    const real = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation(((name: CommandName, payload: Record<string, unknown>, options?: object) => {
      if (payload["photo_uuid"] !== "SIM-LIB-3") return real(name, payload as never, options);
      vi.spyOn(client, "hello").mockReturnValue(null);
      return Promise.reject(new BridgeError("disconnected", "export_photo: connection lost", true, "export_photo"));
    }) as typeof client.request);
    const e: ToolError = await run().then(() => { throw new Error("did not stop"); }, toToolError);
    expect(load((e.details as { record: string }).record).catalog).toBe("D:\\Checks.lrcat");
  });

  it("takes a new part after a continued call that stopped (Greptile, PR #430)", async () => {
    const one = await run({ uuids: ["SIM-LIB-2", "SIM-LIB-3", "SIM-UUID"] }, short());
    const real = client.request.bind(client);
    const spy = vi.spyOn(client, "request").mockImplementation(((name: CommandName, payload: Record<string, unknown>, options?: object) =>
      payload["photo_uuid"] === "SIM-UUID" ? Promise.reject(new BridgeError("timeout", "no response", true, "export_photo")) : real(name, payload as never, options)) as typeof client.request);
    const stop = await run({ uuids: ["SIM-LIB-3", "SIM-UUID"], done_before: 1 }).then(() => { throw new Error("did not stop"); }, toToolError);
    spy.mockRestore();
    const three = await run({ uuids: ["SIM-UUID"], done_before: 2 });
    const all = [one["record"], (stop.details as { record: string }).record, three["record"]].map(load);
    expect(all.map((r) => r.part)).toEqual([1, 2, 3]);
    expect(new Set(all.map((r) => r.run_id)).size).toBe(1);
  });

  it("asks for no more names after a read Lightroom does not answer (Greptile, PR #430)", async () => {
    let asked = 0;
    const real = client.request.bind(client);
    vi.spyOn(client, "request").mockImplementation(((name: CommandName, payload: never, options?: object) => {
      if (name === "export_photo") return Promise.reject(new BridgeError("original_missing", "no original", false, name));
      if (name !== "get_metadata") return real(name, payload, options);
      asked++;
      return Promise.reject(new BridgeError("timeout", "no response", true, name));
    }) as typeof client.request);
    const r = load((await run())["record"]);
    expect([asked, ...r.photos.map((p) => [p.status, p.filename])]).toEqual([1, ["failed", null], ["failed", null]]);
  });

  it("does not fail an export whose record cannot be written", async () => {
    writeFileSync(records, "a file where the folder should be");
    const out = await run();
    expect(out["exported"]).toHaveLength(2);
    expect(out["record_error"]).toMatch(/No export record was written/);
    rmSync(records);
  });

  it("keeps a fingerprint of the settings each photo was exported with, read before its export (Greptile, PR #462)", async () => {
    plugin.handlers.set("get_settings", (p) => ({ ok: true as const, payload: { uuid: String(p["photo_uuid"]), settings: { Exposure2012: 1 } } }));
    const r = load((await run())["record"]);
    expect(r.photos.map((p) => p.settings_hash)).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), expect.stringMatching(/^[0-9a-f]{64}$/)]);
    const names = plugin.received.map((c) => c.name).filter((n) => n === "get_settings" || n === "export_photo");
    expect(names).toEqual(["get_settings", "export_photo", "get_settings", "export_photo"]);
  });

  it("never overwrites a record", async () => {
    const [first] = [await run()];
    const text = readFileSync(String(first["record"]), "utf8");
    await run();
    expect(readdirSync(records)).toHaveLength(2);
    expect(readFileSync(String(first["record"]), "utf8")).toBe(text);
  });
});
