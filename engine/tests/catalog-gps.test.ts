// lr_set_gps (GitHub issue #60; altitude and direction: issue #352) through the Tools class against the simulated
// Lightroom (lightroom-sim-library.ts), its read-back helpers (library\\gps.ts) and its arguments.

import { afterEach, describe, expect, it, vi } from "vitest";
import { gpsLeft, gpsNotTaken, type GpsState } from "../src/library/index.js";
import { CATALOG_DEFS } from "../src/mcp/defs-catalog.js";
import { toToolError, type ToolError } from "../src/mcp/index.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { lr, plugin, sent, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();
afterEach(() => vi.restoreAllMocks());

const fails = async (p: Promise<ToolOutput>): Promise<ToolError> => {
  try {
    await p;
  } catch (err) {
    return toToolError(err);
  }
  throw new Error("expected the call to fail");
};
const NONE: GpsState = { position: null, altitude: null, direction: null };
const AT = { latitude: 48.5818, longitude: 7.7509 };
const schema = (name: string) => CATALOG_DEFS.find((d) => d.name === name)?.schema as (typeof CATALOG_DEFS)[number]["schema"];
const photo = (uuid: string) => lr.library.photos.find((p) => p.uuid === uuid) as (typeof lr.library.photos)[number];
const photos = (out: ToolOutput) => out.json["photos"] as Array<{ uuid: string; before: GpsState; after: GpsState; changed: boolean; note?: string }>;

describe("GPS read-back (library\\gps.ts)", () => {
  it("takes a position within 1e-5 degrees, and a removal only when none is left", () => {
    expect(gpsNotTaken({ position: { latitude: 48.581804, longitude: 7.750896 } }, { position: AT })).toBeNull();
    expect(gpsNotTaken({ position: { latitude: 48.5819, longitude: 7.7509 } }, { position: AT })).toBe("Lightroom read back (48.5819, 7.7509), not (48.5818, 7.7509).");
    expect(gpsNotTaken(NONE, { position: AT })).toBe("Lightroom read back no GPS position, not (48.5818, 7.7509).");
    expect(gpsNotTaken(NONE, { position: null })).toBeNull();
    expect(gpsNotTaken({ position: AT }, { position: null })).toBe("Lightroom read back (48.5818, 7.7509), not no GPS position.");
  });

  it("checks altitude and direction only when asked, 360 degrees being 0", () => {
    const is: GpsState = { position: AT, altitude: 82.3001, direction: 0 };
    expect(gpsNotTaken(is, { altitude: 82.3, direction: 360 })).toBeNull();
    expect(gpsNotTaken(is, { position: AT })).toBeNull();
    expect(gpsNotTaken(is, { altitude: null, direction: 90 })).toBe("Lightroom read back altitude 82.3001 m, not no altitude; direction 0 degrees, not direction 90 degrees.");
    expect(gpsNotTaken({ position: AT }, { altitude: 1 })).toMatch(/older than this tool and did not write the altitude/);
  });

  it("says what became of a value nobody named, only when the position changed", () => {
    const was: GpsState = { position: AT, altitude: 100, direction: 90 };
    const there = { latitude: 1, longitude: 2 };
    expect(gpsLeft(was, { ...was, position: there }, { position: there, direction: 90 })).toMatch(/keeps its altitude 100 m/);
    expect(gpsLeft(was, { ...NONE, direction: 90 }, { position: null, direction: 90 })).toBe("Lightroom changed altitude 100 m to no altitude with the position.");
    expect(gpsLeft(was, was, { position: AT })).toBeNull();
    expect(gpsLeft(was, { ...was, altitude: 5 }, { altitude: 5 })).toBeNull();
    expect(gpsLeft(NONE, { ...NONE, position: AT }, { position: AT })).toBeNull();
  });
});

describe("the arguments", () => {
  it("lr_set_gps: latitude -90..90, longitude -180..180, finite, or null to remove; 1-100 uuids", () => {
    const gps = schema("lr_set_gps");
    const at = (latitude: number, longitude: number) => gps.safeParse({ uuids: ["A"], position: { latitude, longitude } }).success;
    expect(at(-90, 180)).toBe(true);
    expect(at(90, -180)).toBe(true);
    expect(at(90.0001, 0)).toBe(false);
    expect(at(0, -180.5)).toBe(false);
    expect(at(Number.NaN, 0)).toBe(false);
    expect(at(0, Number.POSITIVE_INFINITY)).toBe(false);
    expect(gps.safeParse({ uuids: ["A"], position: null }).success).toBe(true);
    expect(gps.safeParse({ uuids: ["A"] }).success).toBe(false);
    for (const [args, ok] of [[{ altitude: -12.5 }, true], [{ altitude: null }, true], [{ altitude: Number.NaN }, false], [{ direction: 0 }, true], [{ direction: 360 }, true], [{ direction: -1 }, false], [{ direction: 360.5 }, false], [{ direction: null }, true]] as const) {
      expect(gps.safeParse({ uuids: ["A"], ...args }).success, JSON.stringify(args)).toBe(ok);
    }
    expect(gps.safeParse({ uuids: ["A"], position: { latitude: 1 } }).success).toBe(false);
    expect(gps.safeParse({ uuids: [], position: null }).success).toBe(false);
    expect(gps.safeParse({ uuids: Array.from({ length: 101 }, (_, i) => `U${i}`), position: null }).success).toBe(false);
  });
});

describe("lr_set_gps", () => {
  it("sets a position on each photo, with before and after (null for none)", async () => {
    const out = await tools.setGps({ uuids: ["SIM-UUID", "SIM-LIB-2"], position: { latitude: 48.5818, longitude: 7.7509 } });
    expect(sent("set_gps")).toEqual([
      { photo_uuid: "SIM-UUID", latitude: 48.5818, longitude: 7.7509 },
      { photo_uuid: "SIM-LIB-2", latitude: 48.5818, longitude: 7.7509 },
    ]);
    expect(out.json).toMatchObject({ position: { latitude: 48.5818, longitude: 7.7509 }, changed: 2, failed: [] });
    expect(photos(out).map((p) => [p.before.position, p.after.position])).toEqual([
      [null, { latitude: 48.5818, longitude: 7.7509 }],
      [{ latitude: 47.6062, longitude: -122.3321 }, { latitude: 48.5818, longitude: 7.7509 }],
    ]);
  });

  it("removes a position with null, and writes nothing to a photo that has none", async () => {
    const out = await tools.setGps({ uuids: ["SIM-LIB-2", "SIM-LIB-3"], position: null });
    expect(sent("set_gps")).toEqual([
      { photo_uuid: "SIM-LIB-2", clear: true, clear_altitude: true, clear_direction: true },
      { photo_uuid: "SIM-LIB-3", clear: true, clear_altitude: true, clear_direction: true },
    ]);
    expect(photos(out).map((p) => [p.before.position, p.after.position, p.changed])).toEqual([
      [{ latitude: 47.6062, longitude: -122.3321 }, null, true],
      [null, null, false],
    ]);
    expect(lr.library.writes).toBe(1);
  });

  it("lists a position not taken in failed, and keeps `before` when the write gate or the read-back fails", async () => {
    lr.library.dropGps = true;
    const dropped = await tools.setGps({ uuids: ["SIM-LIB-2"], position: null });
    expect(dropped.json["failed"]).toEqual([
      {
        uuid: "SIM-LIB-2",
        code: "GPS_NOT_TAKEN",
        message: "Lightroom read back (47.6062, -122.3321), not no GPS position.",
        before: { position: { latitude: 47.6062, longitude: -122.3321 }, altitude: null, direction: null },
        after: { position: { latitude: 47.6062, longitude: -122.3321 }, altitude: null, direction: null },
      },
    ]);
    lr.library.dropGps = false;
    lr.library.readBackError = "getRawMetadata: catalog busy";
    const lost = (await tools.setGps({ uuids: ["SIM-UUID"], position: { latitude: 1, longitude: 2 } })).json["failed"] as Array<Record<string, unknown>>;
    expect(lost).toEqual([expect.objectContaining({ uuid: "SIM-UUID", code: "READ_BACK_FAILED", before: NONE })]);
    expect(lost[0]?.["message"]).toMatch(/could not read the GPS values back: getRawMetadata: catalog busy/);
    lr.library.readBackError = null;
    lr.library.writeError = "blocked by another write access call";
    const raised = (await tools.setGps({ uuids: ["SIM-LIB-3"], position: { latitude: 1, longitude: 2 } })).json["failed"] as Array<Record<string, unknown>>;
    expect(raised).toEqual([expect.objectContaining({ uuid: "SIM-LIB-3", code: "WRITE_FAILED", before: NONE, after: { ...NONE, position: { latitude: 1, longitude: 2 } } })]);
  });

  it("is refused while a session is open, and sends nothing", async () => {
    await tools.beginSession({ intent_id: "test_plain", return_image: "none" });
    expect((await fails(tools.setGps({ uuids: ["SIM-LIB-2"], position: null }))).code).toBe("SESSION_ALREADY_ACTIVE");
    expect(sent("set_gps")).toEqual([]);
  });

  it("sets, keeps and clears altitude and direction apart from the position, and `before` puts them back", async () => {
    Object.assign(photo("SIM-LIB-2"), { altitude: 100, direction: 90 });
    const out = await tools.setGps({ uuids: ["SIM-LIB-2"], altitude: 120.5, direction: null });
    expect(sent("set_gps")).toEqual([{ photo_uuid: "SIM-LIB-2", altitude: 120.5, clear_direction: true }]);
    const position = { latitude: 47.6062, longitude: -122.3321 };
    expect(photos(out)[0]).toMatchObject({ before: { position, altitude: 100, direction: 90 }, after: { position, altitude: 120.5, direction: null }, changed: true });
    expect(photos(out)[0]).not.toHaveProperty("note");
    const back = { uuids: ["SIM-LIB-2"], ...(photos(out)[0] as { before: GpsState }).before };
    expect(schema("lr_set_gps").safeParse(back).success).toBe(true);
    expect(photos(await tools.setGps(back))[0]?.after).toEqual({ position, altitude: 100, direction: 90 });
  });

  it("removes altitude and direction with the position, except one the call names; an older plugin is not asked for them", async () => {
    Object.assign(photo("SIM-LIB-2"), { altitude: 100, direction: 90 });
    const out = await tools.setGps({ uuids: ["SIM-LIB-2"], position: null, direction: 45 });
    expect(photos(out)[0]?.after).toEqual({ position: null, altitude: null, direction: 45 });
    expect(photos(out)[0]).not.toHaveProperty("note");
    plugin.handlers.set("set_gps", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], filename: "x.NEF", before: AT, after: false } }));
    expect((await tools.setGps({ uuids: ["SIM-LIB-2"], position: null })).json["failed"]).toEqual([]);
  });

  it("notes an altitude left behind by a new position", async () => {
    photo("SIM-LIB-2").altitude = 100;
    const out = await tools.setGps({ uuids: ["SIM-LIB-2", "SIM-UUID"], position: AT });
    expect(photos(out).map((p) => p.note)).toEqual([expect.stringContaining("keeps its altitude 100 m"), undefined]);
  });

  it("names a plugin too old to write an altitude", async () => {
    plugin.handlers.set("set_gps", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], before: false, after: AT } }));
    const out = await tools.setGps({ uuids: ["SIM-UUID"], position: AT, altitude: 3 });
    expect(out.json["failed"]).toMatchObject([{ code: "GPS_NOT_TAKEN", message: expect.stringContaining("Restart Lightroom") }]);
  });
});
