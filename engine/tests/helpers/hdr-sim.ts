// A made-up HDR for lr_set_hdr's tests (issue #360): a gray ramp with a colored band, darkened and flattened while HDREditMode is 1,
// which the SDR sliders brighten and stretch again; the extended curves come and go with the switch, as in the probe
// [handle: docs\reports\phase11\PARITY-PROBES.md "P3, HDR"]. What the sliders do here is not a claim about Lightroom.

import sharp from "sharp";
import { addCopy, lr, plugin } from "./sync-harness.js";

type Json = Record<string, unknown>;
export const CURVES = ["", "Red", "Green", "Blue"].map((c) => [`ToneCurvePV2012${c}`, `ExtendedToneCurvePV2012${c}`] as const);
export const HDR_OFF: Json = { HDREditMode: 0, HDRMaxValue: 4, SDRBlend: 0, SDRBrightness: 0, SDRClarity: 0, SDRContrast: 0, SDRHighlights: 0, SDRShadows: 0, SDRWhites: 0 };

/** The gray level, 0-1, that the ramp's `x` shows. */
function level(x: number, s: Json): number {
  if (s["HDREditMode"] !== 1) return x;
  const n = (k: string) => Number(s[k] ?? 0) / 100;
  const v = 0.1 + 0.6 * x + 0.3 * n("SDRBrightness") + 0.4 * n("SDRContrast") * (x - 0.5) + 0.3 * n("SDRHighlights") * x * x + 0.3 * n("SDRShadows") * (1 - x) * (1 - x) + 0.3 * n("SDRWhites") * x ** 4;
  return Math.min(1, Math.max(0, v));
}

async function picture(s: Json): Promise<Buffer> {
  const [w, h] = [320, 240];
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = level(x / (w - 1), s) * 255;
    px.set(y < h / 2 ? [v, v, v] : [v, v * 0.7, v * 0.5], (y * w + x) * 3);
  }
  return sharp(px, { raw: { width: w, height: h, channels: 3 } }).resize(800, 600).jpeg({ quality: 95 }).toBuffer();
}

function put(uuid: string, settings: Json): Json {
  const s = lr.settingsOf(uuid) as Json;
  const was = s["HDREditMode"];
  Object.assign(s, settings);
  if (s["HDREditMode"] === was) return s;
  for (const [plain, extended] of CURVES) {
    if (s["HDREditMode"] === 1) s[extended] = structuredClone(s[plain] ?? [0, 0, 255, 255]);
    else delete s[extended];
  }
  return s;
}

/** Call in beforeEach, after the sync harness is set up. `refuses`: keys Lightroom does not take. `renders`: the photos rendered. */
export function useHdrSim(): { refuses: Set<string>; renders: string[]; copy: (n: number, changes?: Json) => string } {
  const sim = { refuses: new Set<string>(), renders: [] as string[], copy: (n: number, changes: Json = {}) => addCopy(n, { ...HDR_OFF, ...changes }) };
  Object.assign(lr.settings, HDR_OFF);
  const taken = (settings: Json): Json => Object.fromEntries(Object.entries(settings).filter(([k]) => !sim.refuses.has(k)));
  const real = plugin.handlers.get("export_preview")!;
  plugin.handlers.set("export_preview", async (p, id) => {
    const reply = (await real(p, id)) as { ok: true; payload: { path: string } };
    const uuid = String(p["photo_uuid"] ?? p["target_uuid"] ?? lr.uuid);
    sim.renders.push(uuid);
    await sharp(await picture(lr.settingsOf(uuid) as Json)).toFile(reply.payload.path);
    return reply;
  });
  plugin.handlers.set("set_develop_settings", async (p, id) => {
    const uuid = String(p["photo_uuid"]);
    const made = (await plugin.handlers.get("create_snapshot")!({ photo_uuid: uuid, name: p["snapshot_name"] }, id)) as unknown as { payload: { snapshot_id: string } };
    const s = put(uuid, taken(p["settings"] as Json));
    return { ok: true, payload: { uuid, status: "set", snapshot: { id: made.payload.snapshot_id, name: p["snapshot_name"] }, read_back: structuredClone(s), ms: 5, direct: true } };
  });
  const apply = plugin.handlers.get("apply_settings")!;
  plugin.handlers.set("apply_settings", async (p, id) => {
    if (p["photo_uuid"] === undefined) return apply(p, id); // a session's
    const s = put(String(p["photo_uuid"]), taken(p["settings"] as Json));
    return { ok: true, payload: { uuid: p["photo_uuid"], history_name: p["history_name"], apply_ms: 5, read_back: structuredClone(s) } };
  });
  return sim;
}
