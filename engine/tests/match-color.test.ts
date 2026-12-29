// lr_match_color (src/mcp/tools-match-color.ts, issue #427) against the simulated Lightroom, with a made-up render: a colored
// thing on a gray wall, whose color the stored swatch turns, saturates and brightens. Lightroom's own response is [unverified].

import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { PANEL_DEFS } from "../src/mcp/defs-develop-panels.js";
import type { ToolOutput } from "../src/mcp/tools-shared.js";
import { RED, swatchesOf, useColorSim, type ColorSim, type Hsl } from "./helpers/color-sim.js";
import { addCopy, lr, plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

type Json = Record<string, unknown>;
const def = PANEL_DEFS.find((d) => d.name === "lr_match_color")!;
const BOX = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
let sim: ColorSim;

const list = (uuid: string) => swatchesOf(uuid);
const match = (photos: string[], extra: Json = {}): Promise<ToolOutput> => def.run(tools, def.schema.parse({ reference: { uuid: lr.uuid, box: BOX }, photos: photos.map((uuid) => ({ uuid, box: BOX })), ...extra }) as never) as Promise<ToolOutput>;
const rows = (out: ToolOutput) => out.json["photos"] as Array<Json & { difference: { before: number; after: number } }>;
const sent = (name: string) => plugin.received.filter((r) => r.name === name).map((r) => r.payload);

beforeEach(() => {
  sim = useColorSim();
});

const photo = (n: number, color: Hsl, settings: Json = {}): string => {
  const uuid = addCopy(n, { PointColors: [], ...settings });
  sim.colors.set(uuid, color);
  return uuid;
};

describe("lr_match_color (issue #427)", () => {
  it("matches each photo within the tolerance, with one snapshot, a stated number of renders and a sheet", async () => {
    const [a, b] = [photo(1, [10, 55, 45]), photo(2, [340, 80, 34], { PointColors: [{ SrcHue: 3, SrcSat: 0.5, SrcLum: 0.5, HueShift: 0, SatScale: 0, LumScale: 0 }] })];
    const out = await match([a, b]);
    for (const r of rows(out)) {
      expect(r).toMatchObject({ status: "matched", swatch: { index: 1 }, elsewhere_changed_pct: expect.any(Number) });
      expect(r.difference.after).toBeLessThanOrEqual(2);
      expect(r.difference.before).toBeGreaterThan(5);
      expect(r["renders"]).toBe(sim.renders.filter((u) => u === r["uuid"]).length);
      expect(r["renders"]).toBeLessThanOrEqual(6);
    }
    expect(list(b)).toHaveLength(2); // the user's own swatch is still there
    expect(sim.renders.filter((u) => u === lr.uuid)).toHaveLength(1);
    expect(sent("create_snapshot").length + sent("edit_point_colors").filter((p) => !p["snapshot_id"]).length).toBe(2);
    expect(list(lr.uuid)).toEqual([]);
    expect((await sharp(out.image).metadata()).format).toBe("jpeg");
    expect(def.description.length).toBeLessThanOrEqual(4096);
  });

  it("puts a photo back and names it when nothing brings it closer", async () => {
    sim.response = [0, 0, 0];
    const a = photo(1, [30, 55, 45]);
    const [r] = rows(await match([a]));
    expect(r).toMatchObject({ uuid: a, status: "put_back", put_back: true, reason: expect.stringContaining("did not get closer") });
    expect(r!.difference.after).toBe(r!.difference.before);
    expect(list(a)).toEqual([]);
    expect(r!["renders"]).toBeLessThanOrEqual(6);
  });

  it("keeps a color that got closer but not within the tolerance, and says why it stopped", async () => {
    sim.response = [12, 10, 5];
    const [r] = rows(await match([photo(1, [40, 60, 45])], { max_renders: 4 }));
    expect(r).toMatchObject({ status: "closer", renders: 4, reason: expect.stringContaining("limit of 4 renders") });
    expect(r!.difference.after).toBeLessThan(r!.difference.before);
  });

  it("writes nothing when the color matches already or is close to gray", async () => {
    const out = await match([photo(1, RED), photo(2, [0, 3, 50])]);
    expect(rows(out).map((r) => r["status"])).toEqual(["already", "too_gray"]);
    expect(sent("edit_point_colors")).toEqual([]);
  });

  it("leaves the lightness shift at 0 with lightness false", async () => {
    const a = photo(1, [8, 60, 33]);
    expect(rows(await match([a], { lightness: false }))[0]).toMatchObject({ status: "matched", swatch: { lum_scale: 0 } });
  });

  it("puts a photo back when Lightroom refuses a later change, and goes on with the next", async () => {
    const real = plugin.handlers.get("edit_point_colors")!;
    let n = 0;
    plugin.handlers.set("edit_point_colors", (p, id) => (p["photo_uuid"] === "SIM-COPY-1" && ++n === 2 ? { ok: false, error: { code: "busy", message: "Lightroom is busy", recoverable: true } } : real(p, id)));
    const [a, b] = [photo(1, [30, 40, 50]), photo(2, [10, 60, 45])];
    const [r, s] = rows(await match([a, b]));
    expect(r).toMatchObject({ uuid: a, status: "failed", put_back: true, reason: expect.stringContaining("Lightroom is busy") });
    expect(list(a)).toEqual([]);
    expect(s).toMatchObject({ uuid: b, status: "matched" });
  });

  it("leaves the photo alone when the user changed the swatches between two steps", async () => {
    const real = plugin.handlers.get("edit_point_colors")!;
    let n = 0;
    plugin.handlers.set("edit_point_colors", async (p, id) => {
      if (++n !== 2) return real(p, id);
      const answer = (await real(p, id)) as { ok: true; payload: Json };
      return { ok: true, payload: { ...answer.payload, status: "skipped", reason: "the swatches changed; nothing was changed", snapshot: undefined } };
    });
    const [r] = rows(await match([photo(1, [30, 40, 50])]));
    expect(r).toMatchObject({ status: "failed", put_back: false, reason: expect.stringMatching(/swatches changed.*lr_apply_snapshot with id/), difference: { after: null } });
    expect(n).toBe(2);
    expect(sent("apply_snapshot")).toEqual([]);
  });

  it("goes on when Lightroom stores the swatch's own color a little differently, and gives both (issue #427, run 1)", async () => {
    const real = plugin.handlers.get("edit_point_colors")!;
    plugin.handlers.set("edit_point_colors", (p, id) => {
      const op = p["swatches"] as { action: string; swatch: Record<string, number> };
      return real(op.action === "add" ? { ...p, swatches: { ...op, swatch: { ...op.swatch, SrcHue: Math.round(op.swatch["SrcHue"]! * 20) / 20 } } } : p, id);
    });
    const [r] = rows(await match([photo(1, [10, 55, 45])]));
    expect(r!.status).toBe("matched");
    const { asked, stored } = (r!["swatch"] as { source: Record<string, Record<string, number>> }).source;
    expect(stored!["src_hue"]).not.toBe(asked!["src_hue"]);
    expect(sent("edit_point_colors").map((p) => (p["swatches"] as { loose?: unknown }).loose !== undefined)).toEqual(sent("edit_point_colors").map((_, i) => i === 0));
  });

  it("says when the change reached other parts of the picture", async () => {
    const [r] = rows(await match([photo(1, [40, 60, 45])]));
    expect(r!["elsewhere_changed_pct"]).toBeGreaterThan(5); // the thing is larger than the box
    expect(r!["elsewhere_note"]).toContain("lr_edit_mask");
  });

  it("refuses the reference among the photos, two boxes on one photo, and a reference it cannot read", async () => {
    const a = photo(1, [10, 60, 45]);
    const parse = (photos: string[]) => def.schema.safeParse({ reference: { uuid: lr.uuid, box: BOX }, photos: photos.map((uuid) => ({ uuid, box: BOX })) }).success;
    expect([parse([a]), parse([lr.uuid]), parse([a, a])]).toEqual([true, false, false]);
    const out = await def.run(tools, def.schema.parse({ reference: { uuid: lr.uuid, box: { ...BOX, w: 0.004 } }, photos: [{ uuid: a, box: BOX }] }) as never) as ToolOutput;
    expect(out.json["failed"]).toMatchObject([{ code: "INVALID_ARGUMENTS", message: expect.stringContaining("too small") }]);
    expect(sent("edit_point_colors")).toEqual([]);
  });
});
