// lr_set_develop_settings' items, dry_run and proposal_id (issue #309, src/mcp/tools-develop-review.ts) against the
// simulated Lightroom: a dry run sends no command that writes, and a proposal is written once, as shown, or not at all.

import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { DEVELOP_DEFS } from "../src/mcp/defs-develop.js";
import { Tools, toToolError } from "../src/mcp/index.js";
import { MAX_PROPOSALS, PROPOSAL_MS, setDevelop, type DevelopReviewArgs } from "../src/mcp/tools-develop-review.js";
import type { Budget } from "../src/mcp/tools-files.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { withProfileFor } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import type { LeftOpen } from "../src/session/index.js";
import { CATALOG, REFUSED, addCopy, installCompare, openCatalog } from "./helpers/compare-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

let tools: Tools;
let clock: number;
let A: string, B: string, C: string;
beforeEach(() => {
  clock = Date.now();
  installCompare(plugin, lr);
  openCatalog(client, CATALOG);
  Object.assign(lr.settings, { Exposure2012: 0, Contrast2012: 0 });
  [A, B, C] = [addCopy(lr, "a"), addCopy(lr, "b"), addCopy(lr, "c")];
  tools = new Tools({
    client,
    map,
    previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
    intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir,
    engineVersion: "test",
    ensureBridge: () => client.waitConnected(2000).then(() => undefined),
    now: () => new Date(clock),
  });
});

const call = (args: DevelopReviewArgs, budget?: Budget): Promise<ToolOutput> => tools.call((ctx, a: DevelopReviewArgs) => setDevelop(ctx, a, budget), args);
const apply = (id: unknown, budget?: Budget) => call({ proposal_id: String(id), confirm: true }, budget);
const code = (p: Promise<ToolOutput>): Promise<string> => p.then(() => "taken", (err) => toToolError(err).code);
const names = () => plugin.received.map((r) => r.name);
const written = () => plugin.received.filter((r) => r.name === "set_develop_settings" || r.name === "set_approved_settings").map((r) => [r.payload["photo_uuid"], r.payload["settings"]]);
const photos = (out: ToolOutput) => out.json["photos"] as Array<Record<string, unknown>>;
const exposure = (u: string) => lr.settingsOf(u)["Exposure2012"];
const items = () => [{ uuid: A, settings: { Exposure2012: 0.5 } }, { uuid: B, settings: { Exposure2012: -0.5, Contrast2012: 20 } }];
/** Time is up once one photo is done. */
const onePhoto = (): Budget => { let n = 0; return { now: () => n++ * 1000, ms: 500 }; };

describe("items", () => {
  it("writes each photo's own settings, snapshot first", async () => {
    const out = await call({ items: items() });
    expect(written()).toEqual([[A, { Exposure2012: 0.5 }], [B, { Exposure2012: -0.5, Contrast2012: 20 }]]);
    expect(photos(out)).toMatchObject([{ uuid: A, status: "set", changed: { exposure: { before: 0, after: 0.5 } } }, { uuid: B, status: "set", changed: { contrast: { before: 0, after: 20 } } }]);
  });

  it("says how to go on with items when time is up", async () => {
    const out = await call({ items: items() }, onePhoto());
    expect(out.json).toMatchObject({ not_yet: [B], next: expect.stringContaining("items of the photos in not_yet") });
    expect(exposure(B)).toBe(0);
  });
});

describe("dry_run", () => {
  it("sends reads only and returns before and after, unchanged photos and refused ones with the reason", async () => {
    lr.missing.add(C);
    const sent = names().length;
    const before = JSON.stringify([...lr.copies.values()]);
    const out = await call({ dry_run: true, items: [...items(), { uuid: C, settings: { Exposure2012: 1 } }, { uuid: lr.uuid, settings: { Exposure2012: 0 } }, { uuid: "NOPE", settings: { Exposure2012: 1 } }] });
    expect([...new Set(names().slice(sent))].filter((n) => n !== "ping").sort()).toEqual(["get_context", "get_settings"]);
    expect(JSON.stringify([...lr.copies.values()])).toBe(before);
    expect(out.json).toMatchObject({
      dry_run: true,
      proposal_id: expect.any(String),
      changes: [
        { uuid: A, changes: { Exposure2012: { before: 0, after: 0.5 } } },
        { uuid: B, changes: { Contrast2012: { before: 0, after: 20 }, Exposure2012: { before: 0, after: -0.5 } } },
      ],
      unchanged: [lr.uuid],
      refused: [{ uuid: C, code: "ORIGINAL_MISSING" }, { uuid: "NOPE", code: "UNKNOWN_PHOTO" }],
      counts: { change: 2, unchanged: 1, refused: 2, not_yet: 0 },
    });
  });

  it("refuses a key that is not the photo's and a photo a stopped session left open; gives no proposal when nothing would change", async () => {
    vi.spyOn(tools.sessionManager()!, "leftOpen").mockReturnValue([{ file: "x", log: { session_id: "S", target: { uuid: A }, variants: [], snapshot: { name: "n", id: "i" } } }] as unknown as LeftOpen[]);
    const out = await call({ dry_run: true, items: [items()[0]!, { uuid: B, settings: { NotAKey: 1 } }, { uuid: C, settings: { Exposure2012: 0 } }] });
    expect(out.json).toMatchObject({ refused: [{ uuid: A, code: "SESSION_LEFT_OPEN" }, { uuid: B, code: "UNKNOWN_PARAMETER" }], unchanged: [C] });
    expect(out.json).not.toHaveProperty("proposal_id");
  });

  it("takes uuids with one settings object too, and leaves the photos not read out of the proposal", async () => {
    const out = await call({ dry_run: true, uuids: [A, B], settings: { Exposure2012: 0.3 } }, onePhoto());
    expect(out.json).toMatchObject({ counts: { change: 1, not_yet: 1 }, not_yet: [B], next: expect.stringContaining("dry run of their own") });
    await apply(out.json["proposal_id"]);
    expect(written().map(([u]) => u)).toEqual([A]);
  });
});

describe("ConvertToGrayscale (issue #332)", () => {
  const profile = (name: string) => map.cameraProfiles().toSdk(name);
  const wear = (u: string, name: string) => Object.assign(lr.settingsOf(u), profile(name));
  const bw = (on: boolean, u = A) => ({ items: [{ uuid: u, settings: { ConvertToGrayscale: on } }] });
  const look = (u: string) => (lr.settingsOf(u)["Look"] as { Name: string } | undefined)?.Name;

  it("brings Adobe Monochrome to a raw photo with a color profile, and says so", async () => {
    for (const name of ["Adobe Landscape", "Adobe Color", "Camera Standard"]) {
      wear(A, name);
      const [p] = photos(await call(bw(true)));
      expect(p, name).toMatchObject({ status: "set", changed: { camera_profile: { before: name, after: "Adobe Monochrome" }, ConvertToGrayscale: { before: false, after: true } } });
      expect(look(A), name).toBe("Adobe Monochrome");
    }
  });

  it("proposes the same in a dry run, and writes it", async () => {
    wear(A, "Adobe Landscape");
    const out = await call({ dry_run: true, ...bw(true) });
    expect(out.json["changes"]).toEqual([{ uuid: A, changes: { ConvertToGrayscale: { before: false, after: true }, Look: { before: "Adobe Landscape", after: "Adobe Monochrome" } } }]);
    expect(photos(await apply(out.json["proposal_id"]))[0]).toMatchObject({ status: "set" });
    expect(look(A)).toBe("Adobe Monochrome");
  });

  it("keeps a monochrome profile the photo has", async () => {
    wear(A, "Camera Monochrome");
    await call(bw(true));
    expect(written()).toEqual([[A, { ConvertToGrayscale: true }]]);
  });

  it("is refused off under a monochrome profile, and written off under a color one", async () => {
    wear(A, "Adobe Monochrome");
    Object.assign(wear(B, "Adobe Color"), { ConvertToGrayscale: true });
    const out = await call({ items: [...bw(false).items, ...bw(false, B).items] });
    expect(out.json["failed"]).toEqual([expect.objectContaining({ uuid: A, message: expect.stringContaining("camera_profile") })]);
    expect(written()).toEqual([[B, { ConvertToGrayscale: false }]]);
    expect((await call({ dry_run: true, ...bw(false) })).json["refused"]).toEqual([expect.objectContaining({ uuid: A })]);
  });

  it("writes the switch alone on a rendered photo", () => {
    const rendered = { ...profile("Color") };
    const write = { ConvertToGrayscale: true };
    expect(withProfileFor(map.cameraProfiles(), write, rendered, "rendered")).toEqual(write);
  });
});

describe("proposal_id", () => {
  const propose = async (): Promise<unknown> => (await call({ dry_run: true, items: items() })).json["proposal_id"];

  it("writes exactly the proposal, once, also when it is sent twice at the same time", async () => {
    const id = await propose();
    const [first, second] = await Promise.allSettled([apply(id), apply(id)]);
    expect(first.status).toBe("fulfilled");
    expect(second).toMatchObject({ status: "rejected", reason: { code: "PROPOSAL_UNKNOWN" } });
    expect(written()).toEqual([[A, { Exposure2012: 0.5 }], [B, { Exposure2012: -0.5, Contrast2012: 20 }]]);
    expect(await code(apply(id))).toBe("PROPOSAL_UNKNOWN");
    expect(written()).toHaveLength(2);
  });

  it("is refused once 30 minutes are over, and for an id never given", async () => {
    const [late, inTime] = [await propose(), await propose()];
    clock += PROPOSAL_MS - 1;
    expect(await code(apply(inTime))).toBe("taken");
    const sent = written().length;
    clock += 1;
    expect(await code(apply(late))).toBe("PROPOSAL_UNKNOWN");
    expect(await code(apply("made-up"))).toBe("PROPOSAL_UNKNOWN");
    expect(written()).toHaveLength(sent);
  });

  it("keeps the newest 8", async () => {
    const ids: unknown[] = [];
    for (let i = 0; i <= MAX_PROPOSALS; i++) ids.push(await propose());
    expect(await code(apply(ids[0]))).toBe("PROPOSAL_UNKNOWN");
    expect(await code(apply(ids[1]))).toBe("taken");
  });

  it("skips a photo whose named setting changed since, writes the others, and does not mind another setting", async () => {
    const id = await propose();
    lr.settingsOf(A)["Exposure2012"] = 0.2;
    lr.settingsOf(B)["Texture"] = 15;
    const out = await apply(id);
    expect(photos(out)).toMatchObject([{ uuid: A, status: "changed_since", changed_since: ["Exposure2012"], changed: {} }, { uuid: B, status: "set" }]);
    expect(written().map(([u]) => u)).toEqual([B]);
    expect(plugin.received.filter((r) => r.name === "create_snapshot" || r.name === "apply_snapshot")).toEqual([]);
    expect(exposure(A)).toBe(0.2);
  });

  it("skips a photo the user edits between the check and the write", async () => {
    const id = await propose();
    const real = plugin.handlers.get("set_approved_settings")!;
    plugin.handlers.set("set_approved_settings", (p, rid) => {
      if (p["photo_uuid"] === A) lr.settingsOf(A)["Exposure2012"] = 0.2; // while the plugin selects the photo
      return real(p, rid);
    });
    expect(photos(await apply(id))).toMatchObject([{ uuid: A, status: "changed_since", changed_since: ["Exposure2012"], changed: {} }, { uuid: B, status: "set" }]);
    expect(exposure(A)).toBe(0.2);
  });

  it("writes nothing in another catalog with the same photos and settings, and makes no proposal without knowing the catalog", async () => {
    openCatalog(client, "D:\\Backup\\Main.lrcat");
    const id = await propose();
    const out = await apply(id);
    expect(out.json).toMatchObject({ photos: [], failed: [{ uuid: A, code: "WRONG_CATALOG" }, { uuid: B, code: "WRONG_CATALOG" }] });
    expect([exposure(A), exposure(B)]).toEqual([0, 0]);
    openCatalog(client, undefined as unknown as string);
    expect(await code(propose() as Promise<ToolOutput>)).toBe("FEATURE_UNAVAILABLE");
  });

  it("is refused by a plugin that does not have the checks", async () => {
    const id = await propose();
    plugin.handlers.delete("set_approved_settings");
    expect((await apply(id)).json).toMatchObject({ failed: [{ uuid: A, code: "FEATURE_UNAVAILABLE" }, { uuid: B, code: "FEATURE_UNAVAILABLE" }] });
    expect(exposure(A)).toBe(0);
  });

  it("still puts a photo back when Lightroom does not take a key", async () => {
    const dry = await call({ dry_run: true, items: [{ uuid: A, settings: { Exposure2012: 0.5, LensManualDistortionAmount: REFUSED } }] });
    expect(dry.json["changes"]).toMatchObject([{ unranged: ["LensManualDistortionAmount"] }]);
    expect(photos(await apply(dry.json["proposal_id"]))[0]).toMatchObject({ status: "not_taken" });
    expect(exposure(A)).toBe(0);
  });

  it("out of time, gives the rest a new id good once", async () => {
    const id = await propose();
    clock += PROPOSAL_MS / 2;
    const out = await apply(id, onePhoto());
    const rest = out.json["proposal_id"];
    expect(out.json).toMatchObject({ not_yet: [B], next: expect.stringContaining(String(rest)) });
    expect(rest).not.toBe(id);
    expect(await code(apply(id))).toBe("PROPOSAL_UNKNOWN");
    await apply(rest);
    expect(written().map(([u]) => u)).toEqual([A, B]);
  });

  it("does not give the rest more time than the first id had", async () => {
    const id = await propose();
    clock += PROPOSAL_MS - 1;
    const rest = (await apply(id, onePhoto())).json["proposal_id"];
    clock += 1;
    expect(await code(apply(rest))).toBe("PROPOSAL_UNKNOWN");
    expect(exposure(B)).toBe(0);
  });

  it("is refused while a session is open", async () => {
    const id = await propose();
    await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    expect(await code(apply(id))).toBe("SESSION_ALREADY_ACTIVE");
    expect(await code(call({ dry_run: true, items: items() }))).toBe("SESSION_ALREADY_ACTIVE");
    expect(written()).toEqual([]);
  });
});

it("takes uuids and settings, or items, or a proposal_id alone with confirm: true", () => {
  const schema = DEVELOP_DEFS.find((d) => d.name === "lr_set_develop_settings")!.schema;
  const settings = { Exposure2012: 1 };
  const good = [{ uuids: ["A"], settings }, { uuids: ["A"], settings, dry_run: true, confirm: false }, { items: [{ uuid: "A", settings }] }, { proposal_id: "P", confirm: true, dry_run: false }];
  const bad = [{}, { uuids: ["A"] }, { settings }, { items: [{ uuid: "A", settings }], settings }, { items: [{ uuid: "A", settings }, { uuid: "A", settings }] }, { items: [] }, { proposal_id: "P" }, { proposal_id: "P", confirm: false }, { proposal_id: "P", confirm: true, dry_run: true }, { proposal_id: "P", confirm: true, uuids: ["A"], settings }];
  for (const a of good) expect(schema.safeParse(a).success, JSON.stringify(a)).toBe(true);
  for (const a of bad) expect(schema.safeParse(a).success, JSON.stringify(a)).toBe(false);
});
