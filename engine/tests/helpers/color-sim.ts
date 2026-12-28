// A made-up render for lr_match_color's tests (issue #427): a colored thing on a gray wall, whose color the photo's stored
// Point Color swatches turn, saturate and brighten; and a stand-in for the plugin's edit_point_colors. Not a claim about Lightroom.

import sharp from "sharp";
import { expect } from "vitest";
import { lr, plugin } from "./sync-harness.js";

export type Hsl = [number, number, number];
/** `colors`: the thing's color on each photo; `response`: degrees, saturation and lightness (in %) of one full shift; `renders`: the photos rendered. */
export type ColorSim = { colors: Map<string, Hsl>; response: [number, number, number]; renders: string[] };
export const RED: Hsl = [355, 70, 40];
type Json = Record<string, unknown>;

export const swatchesOf = (uuid: string) => (lr.settingsOf(uuid)["PointColors"] ??= []) as Json[];

/** Call in beforeEach, after the sync harness is set up. */
export function useColorSim(): ColorSim {
  const sim: ColorSim = { colors: new Map([[lr.uuid, RED]]), response: [40, 60, 25], renders: [] };
  lr.settings["PointColors"] = [];
  const real = plugin.handlers.get("export_preview")!;
  plugin.handlers.set("export_preview", async (p, id) => {
    const reply = (await real(p, id)) as { ok: true; payload: { path: string } };
    const uuid = String(p["photo_uuid"]);
    sim.renders.push(uuid);
    const [h, s, l] = sim.colors.get(uuid) as Hsl;
    const of = (k: string) => swatchesOf(uuid).reduce((sum, w) => sum + Number(w[k] ?? 0), 0);
    const [dh, ds, dl] = [of("HueShift") * sim.response[0], of("SatScale") * sim.response[1], of("LumScale") * sim.response[2]];
    const thing = await sharp({ create: { width: 400, height: 300, channels: 3, background: `hsl(${Math.round((h + dh + 360) % 360)}, ${Math.min(100, Math.max(0, Math.round(s + ds)))}%, ${Math.round(l + dl)}%)` } }).png().toBuffer();
    await sharp({ create: { width: 800, height: 600, channels: 3, background: "#777" } }).composite([{ input: thing }]).jpeg({ quality: 95 }).toFile(reply.payload.path);
    return reply;
  });
  plugin.handlers.set("edit_point_colors", async (p, id) => {
    const uuid = String(p["photo_uuid"]);
    const op = p["swatches"] as { action: string; index?: number; swatch: Json; count: number };
    let snapshot_id = p["snapshot_id"] as string | undefined;
    if (!snapshot_id) snapshot_id = ((await plugin.handlers.get("create_snapshot")!({ photo_uuid: uuid, name: p["snapshot_name"] }, id)) as unknown as { payload: { snapshot_id: string } }).payload.snapshot_id;
    expect(op.count).toBe(swatchesOf(uuid).length);
    if (op.action === "add") swatchesOf(uuid).unshift({ ...op.swatch }); // first, so that the engine must find it
    else Object.assign(swatchesOf(uuid)[op.index! - 1]!, op.swatch);
    return { ok: true, payload: { uuid, status: "applied", snapshot: { id: snapshot_id, name: p["snapshot_name"] }, read_back: structuredClone(lr.settingsOf(uuid)), ms: 5 } };
  });
  return sim;
}
