// lr_client_favorites (GitHub issue #367): the names in a client's list, which photo each one is (export records first,
// then file names), and a collection made only after a yes, with exactly the photos shown.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { listedNames, type ExportRecord } from "../src/library/index.js";
import { ToolLog } from "../src/log/index.js";
import { DELIVERY_DEFS } from "../src/mcp/defs-delivery.js";
import { ToolError } from "../src/mcp/errors.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { clientFavorites, type FavoritesArgs } from "../src/mcp/tools-favorites.js";
import { PreviewService } from "../src/preview/index.js";
import { openCatalog } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
afterEach(() => vi.restoreAllMocks());

const names = (text: string) => listedNames(text).names.map((n) => n.name);

describe("the names in a client's list", () => {
  it("reads lines, commas, bullets, numbers and folders, each name once", () => {
    expect(names("IMG_1.jpg\r\nimg_1.JPG\n- IMG_2.jpg\n3. IMG_3-Edit-3.jpg\nweb/IMG 4.jpg, D:\\x\\IMG_5.jpg")).toEqual(["img_1.JPG", "IMG_2.jpg", "IMG_3-Edit-3.jpg", "IMG 4.jpg", "IMG_5.jpg"]);
  });

  it("finds the file names inside a message, and passes over the rest of it", () => {
    const r = listedNames("Hi Jim,\nwe love IMG_1.jpg and (IMG_2.jpg)!\nThanks");
    expect(r.names.map((n) => n.words)).toEqual([["IMG_1.jpg", "IMG_2.jpg"]]);
    expect(r.passed_over).toBeGreaterThan(0);
  });

  it("reads the file name column of a CSV, not the client's name, its notes or a quoted comma", () => {
    expect(names('Name,Filename,Comment\nAnn,"IMG_1, final.jpg",like other.jpg\nAnn,IMG_2.jpg,"say ""yes"""')).toEqual(["IMG_1, final.jpg", "IMG_2.jpg"]);
    expect(names("Client;Photo\nAnn;IMG_1\nAnn;IMG_2")).toEqual(["IMG_1", "IMG_2"]);
    expect(names("Name,Picked\nAnn,IMG_1.jpg")).toEqual(["IMG_1.jpg"]);
  });

  it("keeps a name without its extension beside ones that have it, not the words around them (Greptile, PR #448)", () => {
    const r = listedNames("Hi Jim\nIMG_1.jpg\nIMG_2\nDSC-0042\nThanks!");
    expect([r.names.map((n) => n.name), r.passed_over]).toEqual([["IMG_1.jpg", "IMG_2", "DSC-0042"], 2]);
  });

  it("takes every entry when none has an extension", () => {
    expect(names("IMG_0042, IMG_0043")).toEqual(["IMG_0042", "IMG_0043"]);
  });
});

const CATALOG = "D:\\Checks.lrcat";
let tools: Tools;
let log: ToolLog;
let records: string;
let count: number;
let now: Date;
beforeEach(() => {
  openCatalog(client, CATALOG);
  [records, count, now] = [path.join(tmp, "records"), 0, new Date("2026-12-28T12:00:00Z")];
  log = new ToolLog(path.join(tmp, "tool-log"));
  tools = new Tools({ client, map, log, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, exportRecordDir: records, engineVersion: "test", now: () => now, ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
});

type Row = { uuid: string; file: string; status?: "written" | "overwritten" | "skipped"; filename?: string };
/** An export record, each later than the one before. */
const record = (rows: Row[], over: Partial<ExportRecord> = {}) => {
  const n = ++count;
  const body: ExportRecord = {
    format: "lrc-avg-export-record", version: 1, run_id: `run-${n}`, part: 1, created: `2026-12-0${n}T10:00:00.000Z`, catalog: CATALOG, folder: path.join(tmp, "web"), requested: { format: "jpeg", preset: null }, engine_version: "test",
    photos: rows.map((r) => ({ uuid: r.uuid, filename: r.filename ?? lr.library.find(r.uuid)?.filename ?? null, status: "exported", files: [{ path: path.join(tmp, "web", r.file), status: r.status ?? "written", format: "jpg", width: 1, height: 1, bytes: 1 }] })),
    ...over,
  };
  mkdirSync(records, { recursive: true });
  writeFileSync(path.join(records, `export-${n}.json`), JSON.stringify(body));
};
const add = (uuid: string, filename: string) => lr.library.photos.push({ uuid, local_id: 50 + lr.library.photos.length, filename, rating: 0, keywords: [], day: "2026-09-07", gps: null });
const call = async (args: FavoritesArgs) => (await tools.call(clientFavorites, args)).json;
const ask = (list: string, over: FavoritesArgs = {}) => call({ list, collection: "Smith favorites", ...over });
const refused = (p: Promise<unknown>) => p.then(() => { throw new Error("not refused"); }, toToolError);
const brief = (j: Record<string, unknown>) => (j["matched"] as Array<Record<string, unknown>>).map((m) => [m["name"], m["uuid"], m["by"]]);
const made = () => lr.library.collections.filter((c) => c.name === "Smith favorites");

describe("which photo a name is", () => {
  it("goes through the record of a renamed export first, whatever the catalog's file names say", async () => {
    add("DECOY", "Smith-001.NEF");
    record([{ uuid: "SIM-LIB-2", file: "Smith-001.jpg" }]);
    expect(brief(await ask("smith-001.JPG"))).toEqual([["smith-001.JPG", "SIM-LIB-2", "record"]]);
  });

  it("goes by file name without a record, any extension, and says what is missing", async () => {
    const j = await ask("20260908-_OZ80100.jpg\nIMG_9999.jpg");
    expect(brief(j)).toEqual([["20260908-_OZ80100.jpg", "SIM-LIB-3", "file_name"]]);
    expect(j).toMatchObject({ names: 2, photos: 1, ambiguous: [], missing: ["IMG_9999.jpg"] });
  });

  it("calls a name two photos have ambiguous, with both; export_folder decides between two exports", async () => {
    record([{ uuid: "SIM-LIB-2", file: "Smith-001.jpg" }]);
    record([{ uuid: "SIM-LIB-3", file: "../print/Smith-001.jpg" }], { folder: path.join(tmp, "print") });
    const j = await ask("Smith-001.jpg");
    expect((j["ambiguous"] as Array<{ photos: Array<{ uuid: string }> }>)[0]?.photos.map((p) => p.uuid).sort()).toEqual(["SIM-LIB-2", "SIM-LIB-3"]);
    expect(j).not.toHaveProperty("proposal_id");
    expect(brief(await ask("Smith-001.jpg", { export_folder: path.join(tmp, "print") }))).toEqual([["Smith-001.jpg", "SIM-LIB-3", "record"]]);
  });

  it("believes the newest record of a file, and none that skipped it or is of another catalog", async () => {
    record([{ uuid: "SIM-LIB-2", file: "a.jpg" }]);
    record([{ uuid: "SIM-LIB-3", file: "a.jpg", status: "overwritten" }]);
    record([{ uuid: "SIM-UUID", file: "a.jpg", status: "skipped" }]);
    record([{ uuid: "SIM-UUID", file: "b.jpg" }], { catalog: "D:\\Other.lrcat" });
    const j = await ask("a.jpg, b.jpg");
    expect(brief(j)).toEqual([["a.jpg", "SIM-LIB-3", "record"]]);
    expect(j["missing"]).toEqual(["b.jpg"]);
  });

  it("does not believe a record of this catalog once another one overwrote the file (Greptile, PR #445)", async () => {
    record([{ uuid: "SIM-LIB-2", file: "a.jpg" }]);
    record([{ uuid: "SIM-UUID", file: "a.jpg", status: "overwritten" }], { catalog: "D:\\Other.lrcat" });
    const j = await ask("a.jpg");
    expect(j).toMatchObject({ matched: [], missing: ["a.jpg"] });
  });

  it("believes a newer export of a file that failed after replacing it (Greptile, PR #435)", async () => {
    record([{ uuid: "SIM-LIB-2", file: "a.NEF" }]);
    const failed = { uuid: "SIM-LIB-3", filename: null, status: "failed" as const, code: "MOVE_FAILED", message: "x", files: [{ path: path.join(tmp, "web", "a.NEF"), status: "overwritten" as const, format: "nef", width: null, height: null, bytes: 1 }] };
    record([], { photos: [failed] });
    expect(brief(await ask("a.NEF"))).toEqual([["a.NEF", "SIM-LIB-3", "record"]]);
  });

  it("does not name a photo that left the catalog, but does one renamed there since", async () => {
    record([{ uuid: "GONE", file: "gone.jpg", filename: "x.NEF" }, { uuid: "SIM-LIB-2", file: "kept.jpg", filename: "its old name.NEF" }]);
    const j = await ask("gone.jpg, kept.jpg");
    expect(brief(j)).toEqual([["kept.jpg", "SIM-LIB-2", "record"]]);
    expect(j["missing"]).toEqual(["gone.jpg"]);
  });

  it("reads the names inside a sentence, and names a record it cannot read", async () => {
    record([{ uuid: "SIM-LIB-2", file: "one.jpg" }, { uuid: "SIM-LIB-3", file: "two.jpg" }]);
    writeFileSync(path.join(records, "broken.json"), "{");
    const j = await ask("we love one.jpg and two.jpg but not three.jpg");
    expect(brief(j).map((m) => m[0])).toEqual(["one.jpg", "two.jpg"]);
    expect(j).toMatchObject({ missing: ["three.jpg"], records_not_read: ["broken.json"] });
  });
});

describe("the collection", () => {
  it("is made after the yes only, once, with exactly the photos shown", async () => {
    record([{ uuid: "SIM-LIB-2", file: "a.jpg" }, { uuid: "SIM-LIB-3", file: "b.jpg" }]);
    const shown = await ask("a.jpg, a.jpg, b.jpg, 20260907-_OZ80099.NEF, nope.jpg", { set: "Clients / 2026" });
    expect(shown["photos"]).toBe(2); // two names are one photo
    expect(made()).toEqual([]);
    record([{ uuid: "SIM-UUID", file: "a.jpg", status: "overwritten" }]); // later changes do not reach what was shown
    const id = String(shown["proposal_id"]);
    const j = await call({ proposal_id: id, confirm: true });
    expect(j).toMatchObject({ created: true, asked: 2, added: ["SIM-LIB-2", "SIM-LIB-3"], collection: { set: "Clients / 2026" } });
    expect(made().map((c) => c.photos)).toEqual([["SIM-LIB-2", "SIM-LIB-3"]]);
    expect((await refused(call({ proposal_id: id, confirm: true }))).code).toBe("PROPOSAL_UNKNOWN");
  });

  it("is refused when one of that name holds photos, when the list is shown and again at the yes", async () => {
    expect((await refused(ask("20260908-_OZ80100.jpg", { collection: "birds" }))).code).toBe("COLLECTION_EXISTS");
    const shown = await ask("20260908-_OZ80100.jpg");
    lr.library.collections.push({ local_id: 600, name: "Smith favorites", smart: false, photos: ["SIM-UUID"] });
    expect((await refused(call({ proposal_id: String(shown["proposal_id"]), confirm: true }))).code).toBe("COLLECTION_EXISTS");
    expect(made().map((c) => c.photos)).toEqual([["SIM-UUID"]]);
  });

  it("is one proposal's alone when two are confirmed at once (Greptile, PR #435)", async () => {
    const a = await ask("20260908-_OZ80100.jpg");
    const b = await ask("20260907-_OZ80099.jpg");
    const both = await Promise.allSettled([a, b].map((p) => call({ proposal_id: String(p["proposal_id"]), confirm: true })));
    expect(both.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(made().map((c) => c.photos)).toEqual([["SIM-LIB-3"]]);
  });

  it("is refused for a message with more names in it than a collection takes in one go (Greptile, PR #435)", async () => {
    const list = Array.from({ length: 501 }, (_, i) => `IMG_${i}.jpg`).join(" ");
    expect(listedNames(list).names).toHaveLength(1);
    expect((await refused(ask(list))).code).toBe("TOO_MANY_NAMES");
  });

  it("is not made in another catalog, nor after the time is up", async () => {
    const a = await ask("20260908-_OZ80100.jpg");
    const b = await ask("20260908-_OZ80100.jpg");
    now = new Date(now.getTime() + 31 * 60_000);
    expect((await refused(call({ proposal_id: String(a["proposal_id"]), confirm: true }))).code).toBe("PROPOSAL_UNKNOWN");
    now = new Date(now.getTime() - 31 * 60_000);
    openCatalog(client, "D:\\Other.lrcat");
    expect((await refused(call({ proposal_id: String(b["proposal_id"]), confirm: true }))).code).toBe("WRONG_CATALOG");
    expect(made()).toEqual([]);
  });

  it("is not made when another catalog is opened while the confirmed call is under way (Greptile, PR #455)", async () => {
    const a = await ask("20260908-_OZ80100.jpg");
    const read = plugin.handlers.get("list_collections")!;
    plugin.handlers.set("list_collections", (p, r) => {
      openCatalog(client, "D:\\Other.lrcat");
      return read(p, r);
    });
    expect((await refused(call({ proposal_id: String(a["proposal_id"]), confirm: true }))).code).toBe("WRONG_CATALOG");
    expect(made()).toEqual([]);
  });

  it("offers nothing to confirm when no name was matched", async () => {
    expect(await ask("nope.jpg")).not.toHaveProperty("proposal_id");
    expect((await refused(ask(", ,"))).code).toBe("NO_NAMES");
  });

  it("takes a list with a collection, or a proposal with a yes", () => {
    const ok = (args: unknown) => DELIVERY_DEFS.find((d) => d.name === "lr_client_favorites")?.schema.safeParse(args).success;
    expect([ok({ list: "a.jpg", collection: "A" }), ok({ proposal_id: "x", confirm: true })]).toEqual([true, true]);
    for (const bad of [{ list: "a.jpg" }, { collection: "A" }, { proposal_id: "x" }, { proposal_id: "x", confirm: false }, { proposal_id: "x", confirm: true, list: "a.jpg" }]) expect(ok(bad)).toBe(false);
  });

  it("does not write the client's message into the tool log", async () => {
    await ask("a private word 20260908-_OZ80100.jpg");
    const text = readFileSync(log.file(), "utf8");
    expect(text).toContain('"list_length":36');
    expect(text).not.toContain("private");
    // Refused before it ran, and still running at its deadline (Greptile, PR #435).
    tools.recordRejected("lr_client_favorites", { list: "a private word" }, new ToolError("INVALID_ARGUMENTS", "x", false));
    tools.recordRejected("lr_client_favorites", { list: ["a private word"] }, new ToolError("INVALID_ARGUMENTS", "x", false));
    tools.recordPending("lr_client_favorites", { list: "a private word", collection: "A" }, "detached");
    const all = readFileSync(log.file(), "utf8");
    expect(all.match(/"list_length":/g)).toHaveLength(4);
    expect(all).not.toContain("private");
  });
});
