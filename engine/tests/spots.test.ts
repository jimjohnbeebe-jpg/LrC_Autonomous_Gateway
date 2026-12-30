// GitHub issue #372: lr_spots move, set_type and refresh (tools-spots.ts) and lr_spot_variations (tools-spot-variations.ts)
// against the simulated Lightroom, with a stand-in for Spots.lua whose unit of movement the engine is not told.

import path from "node:path";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import type { SpotAct } from "../src/bridge/index.js";
import { makeKit } from "../src/devtools/parity/kit.js";
import { drawn } from "../src/devtools/parity/auto/spots-generative-372.js";
import { generateSpot, generativeSteps } from "../src/devtools/parity/spot-steps.js";
import { IntentLibrary } from "../src/intents/index.js";
import { SPOT_DEFS } from "../src/mcp/defs-spots.js";
import { Tools } from "../src/mcp/index.js";
import { spotVariations } from "../src/mcp/tools-spot-variations.js";
import { spots, type SpotsArgs } from "../src/mcp/tools-spots.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { spotAt, spotPrint, spotReach, spotSource, unitsTo } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

const docs = (file: string): unknown => JSON.parse(readFileSync(path.join(import.meta.dirname, "../../docs/reports", file), "utf8"));
type Spot = Record<string, unknown> & { Masks: Array<Record<string, unknown>> };
/** Two Heal spots as Lightroom 16.1 stored them, and a generated Remove spot of another photo. */
const HEALS = (docs("phase11/DEVELOP-309/run3/check-d356b32.json") as { steps: Array<{ detail: { seen: { stored: { RetouchAreas: Spot[] } } } }> }).steps[1]!.detail.seen.stored.RetouchAreas;
const GENERATED = (docs("phase8/S10/census/s10__DSC0103.NEF__C3006593.json") as { settings: { RetouchAreas: Spot[] } }).settings.RetouchAreas[0]!;

let tools: Tools;
/** One unit right and one unit down, as this Lightroom moves a spot. */
let unit = { right: { x: 0.0007, y: 0 }, down: { x: 0, y: 0.0011 } };
/** What the last argument true does: false as Lightroom 16.1 seems to, the source alone; true: both. */
let sourceTakesBoth = false;
let variations: string[] = [];
/** Lightroom 16.1 refused these on one spot it had made (Run 4) and took them on another (Run 6). */
let refusesMade = true;
/** Lightroom 16.1 took a clone on a generative spot that was only written as a setting [handle: SPOTS-372.md "Run 5"]. */
let writtenIsOrdinary = false;
let generatedHere = 0;
const areas = () => lr.settings["RetouchAreas"] as Spot[];

function acts(s: Spot, a: SpotAct): void {
  const refuses = refusesMade && s["fill_method"] === "firefly" && !(writtenIsOrdinary && s["pm_patch"] === GENERATED["pm_patch"]);
  if (refuses && (a.call === "move" || (a.call === "type" && a.type !== "heal_patchmatch"))) return;
  if (a.call === "move") {
    const [h, v] = [a.x * (a.side === "left" ? -1 : 1), a.y * (a.up_down === "up" ? -1 : 1)];
    const by = { x: h * unit.right.x + v * unit.down.x, y: h * unit.right.y + v * unit.down.y };
    const m = s.Masks[0]!;
    const dabs = m["Dabs"] as string[] | undefined;
    if (!a.source && dabs) m["Dabs"] = dabs.map((d) => d.replace(/^d (\S+) (\S+)$/, (_all, x: string, y: string) => `d ${(Number(x) + by.x).toFixed(6)} ${(Number(y) + by.y).toFixed(6)}`));
    else if (!a.source || sourceTakesBoth) [m["X"], m["Y"]] = [Number(m["X"]) + by.x, Number(m["Y"]) + by.y];
    if (a.source) [s["SourceX"], s["OffsetY"]] = [Number(s["SourceX"]) + by.x, Number(s["OffsetY"]) + by.y];
  } else if (a.call === "type") {
    s["SpotType"] = a.type;
    if (a.gen_ai) [s["fill_method"], s["pm_patch"]] = ["firefly", `MADE${++generatedHere}`]; else delete s["fill_method"];
  } else if (a.call === "refresh") s["pm_patch"] = "NEW";
  else s["pm_patch"] = variations[(variations.indexOf(String(s["pm_patch"])) + 1) % variations.length];
}

beforeEach(() => {
  unit = { right: { x: 0.0007, y: 0 }, down: { x: 0, y: 0.0011 } };
  sourceTakesBoth = false;
  [writtenIsOrdinary, generatedHere, refusesMade] = [false, 0, true];
  variations = [String(GENERATED["pm_patch"]), "V2", "V3"];
  tools = new Tools({
    client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }),
    sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined),
  });
  delete lr.settings["RemoveAreas"];
  lr.settings["RetouchAreas"] = structuredClone([...HEALS, GENERATED]);
  plugin.handlers.set("list_spots", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], spots: structuredClone(areas()) } }));
  plugin.handlers.set("act_on_spot", async (p, id) => {
    const snap = p["snapshot_id"] ?? ((await plugin.handlers.get("create_snapshot")!({ photo_uuid: p["photo_uuid"], name: p["snapshot_name"] }, id)) as unknown as { payload: { snapshot_id: string } }).payload.snapshot_id;
    const was = JSON.stringify(areas());
    acts(areas()[Number(p["index"]) - 1]!, p["act"] as SpotAct);
    const acted = JSON.stringify(areas()) !== was;
    return { ok: true, payload: { uuid: p["photo_uuid"], status: acted ? "applied" : "unchanged", acted, snapshot: { id: snap, name: p["snapshot_name"] }, spots: structuredClone(areas()), read_back: structuredClone(lr.settings), ms: 5 } };
  });
});

const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
const photo = (out: ToolOutput) => (out.json["photos"] as Array<Record<string, unknown>>)[0]!;
const failure = (out: ToolOutput) => (out.json["failed"] as Array<{ message: string }>)[0]!.message;
const idOf = (index: number): string => String(areas()[index - 1]!.Masks[0]!["MaskID"]);
const change = (index: number, a: Omit<SpotsArgs, "uuid" | "index" | "id">) => tools.call(spots, { uuid: lr.uuid, index, id: idOf(index), ...a });
const variation = (index: number, pick?: string) => tools.call(spotVariations, { uuid: lr.uuid, index, id: idOf(index), ...(pick !== undefined ? { pick } : {}) });

describe("spot places", () => {
  it("reads an ellipse and a painted spot", () => {
    expect(spotAt(HEALS[0])).toEqual({ x: 0.136357, y: 0.106805 });
    expect(spotSource(HEALS[0])).toEqual({ x: 0.14096, y: 0.098447 });
    expect(spotAt(GENERATED)!.y).toBeCloseTo(0.3711, 3);
    expect(spotReach(GENERATED)).toBeCloseTo(0.026667, 5);
    expect(spotAt({ Masks: [{}] })).toBeNull();
    expect(spotPrint({ ...GENERATED, IngestInfo: "other" })).toBe(spotPrint(GENERATED));
  });
  it("gives no units when both directions go the same way", () => {
    expect(unitsTo({ x: 0, y: 0 }, { x: 0.1, y: 0.1 }, { right: { x: 0.01, y: 0 }, down: { x: 0.01, y: 0.00001 } })).toBeNull();
    expect(unitsTo({ x: 0.5, y: 0.5 }, { x: 0.4, y: 0.6 }, { right: { x: 0.01, y: 0 }, down: { x: 0, y: 0.02 } })).toEqual({ right: -10, down: 5 });
  });
});

describe("lr_spots move", () => {
  it("brings a spot to a place without knowing the unit, in one snapshot, its source left alone", async () => {
    const p = photo(await change(1, { action: "move", to: { x: 0.6, y: 0.4 } }));
    expect(p).toMatchObject({ status: "applied", moved: { from: { x: 0.1364, y: 0.1068 } }, source: { from: { x: 0.141 }, to: { x: 0.141 } } });
    expect(spotAt(areas()[0])!.x).toBeCloseTo(0.6, 2);
    expect(spotAt(areas()[0])!.y).toBeCloseTo(0.4, 2);
    expect(new Set(sent("act_on_spot").map((c) => c["snapshot_id"])).size).toBe(2); // none, then the first one's
    expect(sent("act_on_spot").length).toBeLessThanOrEqual(5);
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("takes the source along, on a turned photo too, where right is not the stored right", async () => {
    unit = { right: { x: 0, y: -0.0009 }, down: { x: 0.0006, y: 0 } };
    lr.settings["orientation"] = "BC";
    const p = photo(await change(2, { action: "move", to: { x: 0.5, y: 0.25 }, move_source: true }));
    expect(p).toMatchObject({ status: "applied", moved: { to: { x: expect.closeTo(0.5, 2), y: expect.closeTo(0.25, 2) } } });
    expect(spotSource(areas()[1])).not.toEqual(spotSource(HEALS[1]));
    expect(spotAt(areas()[1])!.x).toBeCloseTo(0.25, 2);
    delete lr.settings["orientation"];
  });

  it.each([false, true])("brings spot and source as far, whether Lightroom's own call moves the source alone or both (%s)", async (both) => {
    sourceTakesBoth = both;
    const [spot, source] = [spotAt(areas()[0])!, spotSource(areas()[0])!];
    expect(photo(await change(1, { action: "move", to: { x: 0.6, y: 0.4 }, move_source: true }))).toMatchObject({ status: "applied" });
    const [now, from] = [spotAt(areas()[0])!, spotSource(areas()[0])!];
    expect(now.x).toBeCloseTo(0.6, 2);
    expect(from.x - source.x).toBeCloseTo(now.x - spot.x, 2);
    expect(from.y - source.y).toBeCloseTo(now.y - spot.y, 2);
    expect(new Set(sent("act_on_spot").map((c) => c["snapshot_id"])).size).toBe(2);
  });

  it("refuses to take a source along out of the photo, or one that is not stored", async () => {
    areas()[0]!["SourceX"] = 0.9;
    expect(failure(await change(1, { action: "move", to: { x: 0.6, y: 0.4 }, move_source: true }))).toMatch(/outside the photo/);
    delete areas()[0]!["SourceX"];
    expect(failure(await change(1, { action: "move", to: { x: 0.6, y: 0.4 }, move_source: true }))).toMatch(/stores no place/);
    expect(sent("act_on_spot")).toEqual([]);
  });

  it("puts the photo back when Lightroom does not move the spot, or moves another as well", async () => {
    unit = { right: { x: 0, y: 0 }, down: { x: 0, y: 0 } };
    expect(photo(await change(1, { action: "move", to: { x: 0.6, y: 0.4 } }))).toMatchObject({ status: "not_taken", put_back: true, reason: expect.stringMatching(/stays where it was/) });
    unit = { right: { x: 0.001, y: 0 }, down: { x: 0, y: 0.001 } };
    const real = plugin.handlers.get("act_on_spot")!;
    plugin.handlers.set("act_on_spot", async (p, id) => {
      const r = await real(p, id);
      areas()[1]!["Opacity"] = 0.3;
      if (r !== "silent" && r.ok) (r.payload as { spots: Spot[] }).spots[1]!["Opacity"] = 0.3;
      return r;
    });
    expect(photo(await change(1, { action: "move", to: { x: 0.6, y: 0.4 } }))).toMatchObject({ status: "not_taken", put_back: true });
    expect(areas()[1]!["Opacity"]).toBe(1);
  });

  it("puts the photo back when a later step fails, and leaves it alone when the user changed the spots meanwhile", async () => {
    const had = JSON.stringify(areas());
    const real = plugin.handlers.get("act_on_spot")!;
    let n = 0;
    plugin.handlers.set("act_on_spot", (p, id) => (++n === 3 ? { ok: false, error: { code: "develop_busy", message: "busy", recoverable: true } } : real(p, id)));
    expect(photo(await change(1, { action: "move", to: { x: 0.6, y: 0.4 } }))).toMatchObject({ status: "failed", put_back: true, reason: expect.stringMatching(/busy.*put back/) });
    expect(JSON.stringify(areas())).toBe(had);
    n = 0;
    plugin.handlers.set("act_on_spot", (p, id) => (++n === 3 ? { ok: true, payload: { uuid: p["photo_uuid"], status: "skipped", reason: "the spots changed since", read_back: structuredClone(lr.settings), ms: 1 } } : real(p, id)));
    const before = sent("apply_snapshot").length;
    expect(photo(await change(1, { action: "move", to: { x: 0.6, y: 0.4 } }))).toMatchObject({ status: "failed", put_back: false, reason: expect.stringMatching(/still on the photo: lr_apply_snapshot/) });
    expect(sent("apply_snapshot")).toHaveLength(before);
  });

  it("changes nothing with a plugin from before these actions, whose edit_spot would delete the spot", async () => {
    plugin.handlers.set("act_on_spot", () => ({ ok: false, error: { code: "unknown_command", message: "unknown command act_on_spot", recoverable: false } }));
    expect(failure(await change(1, { action: "move", to: { x: 0.6, y: 0.4 } }))).toMatch(/Update the plugin/);
    expect(sent("edit_spot")).toEqual([]);
  });

  it("refuses a move without a place, and a wrong id, before anything is sent", async () => {
    expect(failure(await change(1, { action: "move" }))).toMatch(/needs to/);
    expect(failure(await tools.call(spots, { uuid: lr.uuid, action: "move", index: 1, id: "X", to: { x: 0, y: 0 } }))).toMatch(/spots changed since/);
    expect(sent("act_on_spot")).toEqual([]);
  });
});

describe("lr_spots set_type and refresh", () => {
  it("changes the type, with generative AI only when asked for", async () => {
    expect(photo(await change(1, { action: "set_type", type: "clone" }))).toMatchObject({ status: "applied", spots: [{ type: "clone" }, {}, {}] });
    expect(photo(await change(1, { action: "set_type", type: "clone" }))["status"]).toBe("unchanged");
    expect(photo(await change(1, { action: "set_type", type: "remove" }))["status"]).toBe("applied");
    expect(photo(await change(1, { action: "set_type", type: "remove", generative_ai: true }))).toMatchObject({ status: "applied", spots: [{ fill: "firefly" }, {}, {}] });
    expect(sent("act_on_spot").map((p) => (p["act"] as { gen_ai: boolean }).gen_ai)).toEqual([false, false, true]);
    expect(failure(await change(1, { action: "set_type", type: "heal", generative_ai: true }))).toMatch(/only with set_type and type remove/);
  });

  it("says that generative AI may be why a move, clone or heal was not taken, and gives no rule (issue #372)", async () => {
    for (const a of [{ action: "move", to: { x: 0.6, y: 0.4 } }, { action: "set_type", type: "clone" }, { action: "set_type", type: "heal" }] as const) {
      expect(photo(await change(3, a))).toMatchObject({ status: "not_taken", put_back: true, reason: expect.stringMatching(/stays where it was|did not store.*made with generative AI, which may be why/) });
    }
    expect(failure(await change(3, { action: "move", to: { x: 0.6, y: 0.4 }, move_source: true }))).toMatch(/made with generative AI and stores no place/);
    expect(photo(await change(3, { action: "set_type", type: "remove" }))).toMatchObject({ status: "applied", content_lost: expect.stringMatching(/generated content.*is gone/) });
    expect(photo(await change(3, { action: "set_type", type: "clone" }))).not.toHaveProperty("content_lost");
    unit = { right: { x: 0, y: 0 }, down: { x: 0, y: 0 } };
    expect(photo(await change(1, { action: "move", to: { x: 0.6, y: 0.4 } }))["reason"]).not.toMatch(/generative/);
  });

  it("says that the generated content is gone after clone, heal or remove, and not after a move", async () => {
    refusesMade = false;
    for (const type of ["clone", "heal", "remove"] as const) {
      lr.settings["RetouchAreas"] = structuredClone([...HEALS, GENERATED]);
      expect(photo(await change(3, { action: "set_type", type }))).toMatchObject({ status: "applied", content_lost: expect.any(String) });
    }
    lr.settings["RetouchAreas"] = structuredClone([...HEALS, GENERATED]);
    expect(photo(await change(1, { action: "set_type", type: "clone" }))).not.toHaveProperty("content_lost");
  });

  it.each([true, false])("the check has Lightroom make a new generative spot before each try, and its steps hold whether such a spot takes a change or not (refused: %s)", async (refuses) => {
    [writtenIsOrdinary, refusesMade] = [true, refuses];
    const previews = new PreviewService(client, { previewDir: path.join(tmp, "previews") });
    const { kit, steps, findings } = makeKit({ client, map, previews, tools }, { root: tmp, out: tmp, fixtures: tmp, say: () => undefined });
    const settle = { ms: 1, times: 5 };
    await generativeSteps(kit, lr.uuid, () => generateSpot(kit, lr.uuid, settle), settle);
    expect(steps.filter((s) => !s.ok)).toEqual([]);
    expect(generatedHere).toBe(5);
    expect(Object.keys(findings)).toEqual(["generative, move", "generative, clone", "generative, heal", "after remove, move", "after remove, clone", "after remove, heal"]);
    expect(findings["generative, move"]).toMatchObject({ status: refuses ? "not_taken" : "applied", fill_before: "firefly", fill_after: "firefly" });
    const { width, channels } = await sharp(await drawn(path.join(tmp, "drawn.jpg"))).metadata();
    expect([width, channels]).toEqual([2400, 3]);
  });

  it("the check is skipped when Lightroom does not generate", async () => {
    writtenIsOrdinary = true;
    const real = plugin.handlers.get("act_on_spot")!;
    plugin.handlers.set("act_on_spot", (p, id) => real({ ...p, act: { ...(p["act"] as object), gen_ai: false } }, id));
    const { kit } = makeKit({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), tools }, { root: tmp, out: tmp, fixtures: tmp, say: () => undefined });
    await expect(generateSpot(kit, lr.uuid, { ms: 1, times: 5 })).rejects.toThrow(/did not make the spot remove with generative AI/);
  });

  it("puts the photo back when Lightroom generated without being asked", async () => {
    const real = plugin.handlers.get("act_on_spot")!;
    plugin.handlers.set("act_on_spot", (p, id) => real({ ...p, act: { ...(p["act"] as object), gen_ai: true } }, id));
    expect(photo(await change(1, { action: "set_type", type: "remove" }))).toMatchObject({ status: "not_taken", put_back: true });
  });

  it("asks for new results of a generated spot only", async () => {
    expect(failure(await change(1, { action: "refresh" }))).toMatch(/not made with generative AI/);
    expect(photo(await change(3, { action: "refresh" }))["status"]).toBe("applied");
    expect(photo(await change(3, { action: "refresh" }))).toMatchObject({ status: "not_taken", put_back: true });
  });
});

describe("lr_spot_variations", () => {
  it("shows every result once in one picture and puts the photo back; a pick then stays", async () => {
    const out = await variation(3);
    const p = photo(out);
    expect(p).toMatchObject({ status: "compared", put_back: true, variations: [{ cell: "A", now: true }, { cell: "B" }, { cell: "C" }] });
    expect((await sharp(out.image).metadata()).width).toBeGreaterThan(200);
    expect(areas()[2]!["pm_patch"]).toBe(GENERATED["pm_patch"]);
    const id = (p["variations"] as Array<{ variation_id: string }>)[2]!.variation_id;
    expect(photo(await variation(3, id))).toMatchObject({ status: "applied" });
    expect(areas()[2]!["pm_patch"]).toBe("V3");
    expect(photo(await variation(3, id))["status"]).toBe("unchanged");
  });

  it("says when there is no other one, and refuses a spot made without generative AI", async () => {
    variations = [String(GENERATED["pm_patch"])];
    const out = await variation(3);
    expect(photo(out)).toMatchObject({ status: "no_variations", reason: expect.stringMatching(/no other result/) });
    expect(out.image).toBeUndefined();
    expect(failure(await variation(1))).toMatch(/no variations/);
  });

  it("puts the photo back when the pick is not among them any more, and after a step that fails", async () => {
    expect(photo(await variation(3, "gone"))).toMatchObject({ status: "not_taken", put_back: true });
    const real = plugin.handlers.get("act_on_spot")!;
    let n = 0;
    plugin.handlers.set("act_on_spot", (p, id) => (++n === 2 ? { ok: false, error: { code: "develop_busy", message: "busy", recoverable: true } } : real(p, id)));
    expect(photo(await variation(3))).toMatchObject({ status: "compared", put_back: true, reason: expect.stringMatching(/not all of them/) });
    expect(areas()[2]!["pm_patch"]).toBe(GENERATED["pm_patch"]);
  });
});

it("takes a place and a type only as Lightroom has them", () => {
  const schema = SPOT_DEFS.find((d) => d.name === "lr_spots")!.schema;
  const of = (a: object) => schema.safeParse({ uuid: "A", index: 1, id: "x", ...a }).success;
  expect([of({ action: "move", to: { x: 1.2, y: 0 } }), of({ action: "set_type", type: "patch" }), of({ action: "set_type", type: "heal" })]).toEqual([false, false, true]);
});
