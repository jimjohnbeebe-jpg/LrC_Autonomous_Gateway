// Issue #309: lr_set_upright_guides (params\upright.ts, tools-upright.ts) against a stand-in for the plugin's
// set_upright_guides (Upright.lua). What Lightroom does with the keys: docs\reports\phase11\DEVELOP-309.md "Run 1".

import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { IntentLibrary } from "../src/intents/index.js";
import { DEVELOP_DEFS } from "../src/mcp/defs-develop.js";
import { Tools } from "../src/mcp/index.js";
import { setUprightGuides } from "../src/mcp/tools-upright.js";
import { cropFrame, loadDefaultSdkKeys, sdkPassthrough, transformOn, uprightNotTaken, uprightWrite, type SdkSettings, type UprightGuide } from "../src/params/index.js";
import { PreviewService } from "../src/preview/index.js";
import { luaize } from "./helpers/lightroom-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

const MATRIX = "0.961976737,0.042046645,-0.001873528,-0.072829902,0.963118074,0.055879616,-0.000019589,0.002169443,1.000000000";
const IDENTITY_MATRIX = "1.000000000,0.000000000,0.000000000,0.000000000,1.000000000,0.000000000,0.000000000,0.000000000,1.000000000"; // as in the live dump
const GUIDES: UprightGuide[] = [{ x1: 0.1, y1: 0.2, x2: 0.1, y2: 0.8 }, { x1: 0.9, y1: 0.25, x2: 0.85, y2: 0.75 }];
const segment = (sdk: SdkSettings, size: { width: number; height: number } | null = null, g = GUIDES[0]!): number[] =>
  String(uprightWrite(cropFrame(sdk, size), [g, g]).settings["UprightFourSegments_0"]).split(",").map(Number);
const near = (got: number[], want: number[]) => want.forEach((v, i) => expect(got[i]).toBeCloseTo(v, 8));

describe("params: uprightWrite", () => {
  it("writes the guides as the live dump has them, Upright off, the old matrix cleared, and Guided to choose after", () => {
    expect(uprightWrite(cropFrame({}, null), GUIDES)).toEqual({
      settings: {
        PerspectiveUpright: 0,
        UprightFourSegmentsCount: 2,
        UprightTransform_5: "",
        UprightFourSegments_0: "0.100000000,0.200000000,0.100000000,0.800000000",
        UprightFourSegments_1: "0.900000000,0.250000000,0.850000000,0.750000000",
      },
      mode: { param: "PerspectiveUpright", value: 5 },
      transform: "UprightTransform_5",
    });
  });

  it("maps a point through a crop: 0.1 of a crop from 0.2 to 0.7 is 0.25 of the photo", () => {
    near(segment({ CropLeft: 0.2, CropTop: 0.1, CropRight: 0.7, CropBottom: 0.6 }), [0.25, 0.2, 0.25, 0.5]);
  });

  it("maps a point through a rotated crop, in pixels (a 3:2 photo, a 10 degree crop)", () => {
    const [k, th] = [1.5, (10 * Math.PI) / 180];
    const [w, h] = [1, 0.5]; // the crop's own sides, the photo's height being 1
    const [c, s] = [Math.cos(th), Math.sin(th)];
    const [x0, y0] = [0.3, 0.2]; // its top-left corner
    const at = (u: number, v: number): [number, number] => [(x0 + u * w * c - v * h * s) / k, y0 + u * w * s + v * h * c];
    const [[l, t], [r, b]] = [at(0, 0), at(1, 1)];
    near(segment({ CropLeft: l, CropTop: t, CropRight: r, CropBottom: b, CropAngle: 10 }, { width: 6000, height: 4000 }), [...at(0.1, 0.2), ...at(0.1, 0.8)]);
  });

  it("maps a point on turned and mirrored photos, which the mask tools refuse", () => {
    near(segment({ orientation: "BC" }), [0.2, 0.9, 0.8, 0.9]);
    near(segment({ orientation: "BA" }), [0.9, 0.2, 0.9, 0.8]);
    near(segment({ orientation: "AD" }), [0.8, 0.9, 0.2, 0.9]);
    near(segment({ orientation: "BA", CropLeft: 0.2, CropTop: 0.1, CropRight: 0.7, CropBottom: 0.6 }), [0.65, 0.2, 0.65, 0.5]);
  });

  it("names each key that did not read back, and none for equal numbers written otherwise", () => {
    const w = uprightWrite(cropFrame({}, null), GUIDES);
    const taken = { ...w.settings, PerspectiveUpright: 5, UprightTransform_5: MATRIX, UprightFourSegments_1: "0.9,0.25,0.85,0.75" };
    expect(uprightNotTaken(w, taken)).toEqual([]);
    expect(uprightNotTaken(w, { ...taken, UprightFourSegments_1: undefined })).toEqual(["UprightFourSegments_1"]);
    expect(uprightNotTaken(w, {})).toEqual(["PerspectiveUpright", "UprightFourSegmentsCount", "UprightFourSegments_0", "UprightFourSegments_1", "UprightTransform_5"]);
    expect(transformOn({ PerspectiveUpright: 1, PerspectiveScale: 100, PerspectiveRotate: -1.1 })).toEqual(["PerspectiveUpright", "PerspectiveRotate"]);
    expect([transformOn({ ReshapeAmount: 0 }), transformOn({ ReshapeAmount: 40 })]).toEqual([[], ["ReshapeAmount"]]); // issue #383
  });

  it("refuses a frame it cannot map in words about guides, not masks", () => {
    expect(() => uprightWrite(cropFrame({ orientation: "ZZ" }, null), GUIDES)).toThrow(/guides cannot be placed.*orientation is "ZZ"/);
  });

  it("leaves the three candidate names out of the pinned dumps, and turning Upright off is taken by lr_set_develop_settings", () => {
    const keys = loadDefaultSdkKeys();
    for (const pipeline of ["raw", "rendered"] as const) {
      for (const n of [1, 2, 3]) expect(() => keys[pipeline].get(`UprightFourSegments_${n}`)).toThrow();
      expect(sdkPassthrough(map, { PerspectiveUpright: 0 }, { processVersion: "15.4", pipeline }).sdk).toEqual({ PerspectiveUpright: 0 });
    }
  });
});

describe("lr_set_upright_guides", () => {
  useSessionHarness();
  let tools: Tools;
  /** What the stand-in changes after a write, and answers beside it. */
  let fault: { settings?: SdkSettings; answer?: Record<string, unknown> };
  beforeEach(() => {
    fault = {};
    tools = new Tools({
      client,
      map,
      previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }),
      intents: new IntentLibrary({ map, userDir }),
      sessionLogDir: logDir,
      engineVersion: "test",
      ensureBridge: () => client.waitConnected(2000).then(() => undefined),
    });
    const create = plugin.handlers.get("create_snapshot")!;
    plugin.handlers.set("set_upright_guides", async (p, id) => {
      const u = String(p["photo_uuid"]);
      const snap = (await create({ photo_uuid: u, name: p["snapshot_name"] }, id)) as { ok: true; payload: { snapshot_id: string } };
      const s = lr.settingsOf(u);
      Object.assign(s, p["settings"], { PerspectiveUpright: 5, UprightTransform_5: MATRIX, PerspectiveVertical: 0 }, fault.settings);
      return { ok: true, payload: { uuid: u, status: "set", wrote: true, computed: true, attempts: 1, snapshot: { id: snap.payload.snapshot_id, name: p["snapshot_name"] }, read_back: luaize(s), ms: 5, ...fault.answer } };
    });
  });
  const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);
  const go = async (guides = GUIDES) => ((await tools.call(setUprightGuides, { uuid: lr.uuid, guides })).json["photos"] as Array<Record<string, unknown>>)[0]!;

  it("sends the converted guides once, snapshot named first, and says unchanged the second time", async () => {
    Object.assign(lr.settings, { CropLeft: 0.2, CropTop: 0.1, CropRight: 0.7, CropBottom: 0.6 });
    const p = await go();
    expect(p).toMatchObject({ edges_note: expect.stringContaining("CropConstrainToWarp"), status: "set", changed: { PerspectiveUpright: { after: 5 } }, snapshot: { name: expect.stringMatching(/^AVG pre-upright /) } });
    expect(p).not.toHaveProperty("warnings");
    expect(sent("set_upright_guides")[0]).toMatchObject({ settings: { UprightFourSegments_0: "0.250000000,0.200000000,0.250000000,0.500000000" }, history_name: expect.stringMatching(/^AVG upright guides /) });
    expect(sent("get_context")).toEqual([]); // no crop angle: the photo's size is not needed
    expect(await go()).toMatchObject({ status: "unchanged", changed: {} });
    expect(sent("set_upright_guides")).toHaveLength(1);
  });

  it("takes several photos, each with its own guides: one that cannot be read does not stop the next (issue #364)", async () => {
    const second = "SIM-COPY-1";
    lr.copies.set(second, { uuid: second, local_id: 101, copy_name: "B", settings: { ...structuredClone(lr.settings), orientation: "BC" } });
    const items = [{ uuid: "missing", guides: GUIDES }, { uuid: lr.uuid, guides: GUIDES }, { uuid: second, guides: [GUIDES[1]!, GUIDES[0]!] }];
    const { json } = await tools.call(setUprightGuides, { items });
    expect(json["failed"]).toEqual([expect.objectContaining({ uuid: "missing" })]);
    expect((json["photos"] as Array<{ uuid: string; status: string }>).map((p) => [p.uuid, p.status])).toEqual([[lr.uuid, "set"], [second, "set"]]);
    expect(sent("set_upright_guides").map((p) => (p["settings"] as SdkSettings)["UprightFourSegments_1"])).toEqual(["0.900000000,0.250000000,0.850000000,0.750000000", "0.200000000,0.900000000,0.800000000,0.900000000"]);
  });

  it("says to call again with the items that are left when time is up", async () => {
    let t = 0;
    const second = "SIM-COPY-1";
    lr.copies.set(second, { uuid: second, local_id: 101, copy_name: "B", settings: structuredClone(lr.settings) });
    const items = [lr.uuid, second].map((uuid) => ({ uuid, guides: GUIDES }));
    const { json } = await tools.call((ctx, a: { items: typeof items }) => setUprightGuides(ctx, a, { now: () => (t += 40_000), ms: 30_000 }), { items });
    expect(json["not_yet"]).toEqual([second]);
    expect(json["next"]).toMatch(/only the items whose uuid is in not_yet \(1\)/);
  });

  it("asks for the photo's size on a rotated crop, by its uuid", async () => {
    Object.assign(lr.settings, { CropLeft: 0.2, CropTop: 0.2, CropRight: 0.7, CropBottom: 0.7, CropAngle: 5 });
    expect((await go()).status).toBe("set");
    expect(sent("get_context")).toEqual([{ photo_uuid: lr.uuid }]);
  });

  it("warns when the correction is none, and writes the same guides again instead of unchanged", async () => {
    fault = { settings: { UprightTransform_5: IDENTITY_MATRIX } };
    for (const n of [1, 2]) {
      const p = await go();
      expect(p).toMatchObject({ status: "set", warnings: [expect.stringMatching(/correction.*is none/)] });
      expect(sent("set_upright_guides")).toHaveLength(n);
    }
  });

  it("names a crop Lightroom moved, after a write and after a put-back that left it", async () => {
    fault = { settings: { CropLeft: 0.05 } };
    expect(await go()).toMatchObject({ status: "set", changed: { CropLeft: { after: 0.05 } } });
    delete lr.settings["CropLeft"];
    lr.settings["UprightFourSegments_0"] = "";
    fault = { settings: { CropLeft: 0.05, UprightFourSegments_1: "" } };
    plugin.handlers.set("apply_snapshot", () => ({ ok: true, payload: { uuid: lr.uuid, read_back: luaize(lr.settingsOf(lr.uuid)) } }));
    expect(await go()).toMatchObject({ status: "not_taken", changed: { CropLeft: { after: 0.05 } } });
  });

  it("warns when Transform was on, since the preview was warped", async () => {
    lr.settings["PerspectiveVertical"] = 20;
    expect((await go())["warnings"]).toEqual([expect.stringMatching(/PerspectiveVertical.*already warped/)]);
  });

  it("puts the photo back and names the key Lightroom did not take, or the correction it did not compute", async () => {
    lr.settings["PerspectiveVertical"] = 20;
    fault = { settings: { UprightFourSegments_1: "" } };
    const p = await go();
    expect(p).toMatchObject({ status: "not_taken", not_taken: ["UprightFourSegments_1"], reason: expect.stringMatching(/UprightFourSegments_1; the photo was put back/) });
    expect(sent("apply_snapshot")).toEqual([expect.objectContaining({ photo_uuid: lr.uuid, restore_view: true })]);
    expect(lr.settings["PerspectiveVertical"]).toBe(20);
    fault = { answer: { computed: false } };
    expect(await go()).toMatchObject({ status: "not_taken", not_taken: ["UprightTransform_5"], reason: expect.stringMatching(/bring Lightroom to the front/) });
  });

  it("puts the photo back after a failure that came after the write, and not after one before it", async () => {
    fault = { answer: { status: "failed", reason: "another photo became active in Develop", computed: false } };
    expect(await go()).toMatchObject({ status: "not_taken", reason: expect.stringMatching(/^another photo became active in Develop; the photo was put back/) });
    fault = { answer: { status: "failed", reason: "busy", wrote: false, computed: false } };
    expect(await go()).toMatchObject({ status: "failed", reason: "busy" });
    expect(sent("apply_snapshot")).toHaveLength(1);
  });

  it("says so, with the snapshot's id, when the put-back fails too", async () => {
    fault = { answer: { computed: false } };
    plugin.handlers.set("apply_snapshot", () => ({ ok: false, error: { code: "gate_busy", message: "busy", recoverable: true } }));
    expect((await go())["reason"]).toMatch(/putting the photo back failed too.*lr_apply_snapshot with id/);
  });

  it("takes 2-4 guides in 0-1, none too short", () => {
    const schema = DEVELOP_DEFS.find((d) => d.name === "lr_set_upright_guides")!.schema;
    const [a, b] = GUIDES as [UprightGuide, UprightGuide];
    const ok = (guides: unknown[]) => schema.safeParse({ uuid: "A", guides }).success;
    expect([[a, b], [a, b, { x1: 0.2, y1: 0.1, x2: 0.8, y2: 0.1 }, { x1: 0.2, y1: 0.9, x2: 0.8, y2: 0.9 }]].map(ok)).toEqual([true, true]);
    expect([[a], [a, b, a, b, a], [a, { ...b, x2: 1.1 }], [a, { x1: 0.5, y1: 0.5, x2: 0.51, y2: 0.51 }], [a, a], [a, b, { x1: a.x2, y1: a.y2, x2: a.x1, y2: a.y1 }]].map(ok)).toEqual([false, false, false, false, false, false]);
  });
});
