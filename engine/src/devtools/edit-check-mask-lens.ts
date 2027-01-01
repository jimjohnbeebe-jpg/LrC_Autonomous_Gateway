// `npm run edit:check -- mask-lens`: where Lightroom draws a brush, a radial and a linear mask against where they were
// asked for, with the lens profile on and off, with and without a crop. In Jim's free test of 2026-12-31 a brush stroke
// landed above its place on a photo with the lens profile on [stated: Jim]. Each mask is measured in lr_inspect_mask's
// black and white picture. To run it on another photo, give that one the name in SOURCES in a folder of its own and
// name the folder with --fixtures. Report: docs\reports\phase11\RESET-BRUSH.md.

import sharp from "sharp";
import { answered, openedSettings, settingsOf, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";
import { callShown } from "./photo-check.js";

export const SOURCES = ["20260906-_OZ80005.NEF"] as const;

/** How far from its place a mask may be: about 8 px on a 1600 px picture [inference: the figure]. */
const NEAR = 0.005;
const ALONG = [0.08, 0.5, 0.92];
/** Single dabs over the picture: the shift at each shows the shape of a distortion. */
const DABS: Point[] = ALONG.flatMap((y) => ALONG.map((x) => ({ x, y })));
const DAB_RADIUS = 0.015;
const OVAL = { left: 0.06, top: 0.06, right: 0.16, bottom: 0.16 };
const RAMP = { zero: { x: 0.5, y: 0.04 }, full: { x: 0.5, y: 0.16 } };
/** Around a dab or oval, in 0-1 of the picture: wide enough for a shift of 0.03. */
const WINDOW = 0.09;

type Point = { x: number; y: number };
export type Matte = { data: Uint8Array; width: number; height: number };
const at = (m: Matte, x: number, y: number): number => (m.data[y * m.width + x] as number) / 255;
const clampTo = (v: number, n: number): number => Math.min(n, Math.max(0, Math.round(v)));
const r4 = (v: number): number => Math.round(v * 10_000) / 10_000;

/** The middle of the paint around `p`, weighted by its strength; null where there is none. */
export function centerNear(m: Matte, p: Point, window = WINDOW): Point | null {
  const [x0, x1] = [clampTo((p.x - window) * m.width, m.width), clampTo((p.x + window) * m.width, m.width)];
  const [y0, y1] = [clampTo((p.y - window) * m.height, m.height), clampTo((p.y + window) * m.height, m.height)];
  let [sum, sx, sy] = [0, 0, 0];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const v = at(m, x, y);
    if (v < 0.1) continue;
    [sum, sx, sy] = [sum + v, sx + v * (x + 0.5), sy + v * (y + 0.5)];
  }
  return sum === 0 ? null : { x: sx / sum / m.width, y: sy / sum / m.height };
}

/** The height at which a ramp from nothing (top) to full (below) is at half strength, in the column at `x`; null when it never is. */
export function halfway(m: Matte, x: number): number | null {
  const col = Math.min(m.width - 1, clampTo(x * m.width, m.width));
  for (let y = 0; y < m.height; y++) if (at(m, col, y) >= 0.5) return (y + 0.5) / m.height;
  return null;
}

async function matteOf(image: Buffer, json: Json): Promise<Matte> {
  const p = ((json["image"] as Json)["panels"] as Array<{ left: number; top: number; width: number; height: number }>)[0]!;
  const { data, info } = await sharp(image).extract({ left: p.left, top: p.top, width: p.width, height: p.height }).greyscale().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  return { data: Uint8Array.from({ length: info.width * info.height }, (_, i) => data[i * info.channels] as number), width: info.width, height: info.height };
}

const shift = (asked: Point, got: Point | null) => ({ asked, got: got && { x: r4(got.x), y: r4(got.y) }, dx: got && r4(got.x - asked.x), dy: got && r4(got.y - asked.y) });
const isNear = (s: { dx: number | null; dy: number | null }, near = NEAR): boolean => s.dx !== null && s.dy !== null && Math.abs(s.dx) <= near && Math.abs(s.dy) <= near;
/** A ramp has no middle to measure, only its half strength, which read 0.0047 to 0.0057 off with the profile off too. */
const RAMP_NEAR = 0.008;

export async function run(c: EditCheck): Promise<void> {
  const [raw] = c.uuids as [string];
  await openedSettings(c, raw);
  const start = (answered(await call(c.tools, "lr_create_snapshot", { uuid: raw, name: "AVG check start" }))["snapshot"] as Json)["id"];
  const masks: ReadonlyArray<[kind: string, geometry: Json]> = [
    ["brush", { strokes: DABS.map((p) => ({ points: [p], radius: DAB_RADIUS, feather: 50 })) }],
    ["radial", { ...OVAL, feather: 0 }],
    ["linear", RAMP],
  ];
  const draw = async (): Promise<string[]> => {
    await c.client.request("select_photo", { uuid: raw, in_develop: true }, { timeoutMs: 60_000 });
    const session_id = answered(await call(c.tools, "lr_begin_session", { return_image: "none", max_passes: 8, guardrails: { clip_high_pct: 100, clip_low_pct: 100 } }))["session_id"];
    const ids: string[] = [];
    try {
      for (const [kind, geometry] of masks) ids.push(String((answered(await call(c.tools, "lr_create_mask", { session_id, kind, geometry, sliders: { "local.exposure": 0.3 }, rationale: "edit check", return_image: "none" }))["mask"] as Json)["id"]));
    } finally {
      answered(await call(c.tools, "lr_end_session", { session_id, outcome: "accept" }));
    }
    return ids;
  };
  const look = async (mask_id: string): Promise<Matte> => {
    const { json, image } = await callShown(c.tools, "lr_inspect_mask", { uuid: raw, mask_id });
    answered(json);
    if (!image || !json["image"]) throw new Error("lr_inspect_mask gave no picture");
    return matteOf(image, json);
  };
  for (const profile of [false, true]) for (const crop of [false, true]) {
    await step(c, `lens profile ${profile ? "on" : "off"}, ${crop ? "cropped" : "not cropped"}`, async () => {
      answered(await call(c.tools, "lr_apply_snapshot", { uuid: raw, snapshot_id: start, confirm: true }));
      answered(await call(c.tools, "lr_set_develop_settings", { uuids: [raw], settings: { EnableLensCorrections: true, LensProfileEnable: profile ? 1 : 0 } }));
      if (crop) answered(await call(c.tools, "lr_crop", { uuids: [raw], box: { x: 0.03, y: 0.005, w: 0.945, h: 0.945 }, return_image: "none" }));
      const [brush, radial, linear] = (await draw()) as [string, string, string];
      const painted = await look(brush);
      const dabs = DABS.map((p) => shift(p, centerNear(painted, p)));
      const middle = { x: (OVAL.left + OVAL.right) / 2, y: (OVAL.top + OVAL.bottom) / 2 };
      const oval = shift(middle, centerNear(await look(radial), middle));
      const drawn = await look(linear);
      const ramp = ALONG.map((x) => { const y = halfway(drawn, x); return shift({ x, y: (RAMP.zero.y + RAMP.full.y) / 2 }, y === null ? null : { x, y }); });
      const now = await settingsOf(c, raw);
      const lens = Object.fromEntries(Object.entries(now).filter(([k]) => /^(Lens|EnableLens|Crop)/.test(k)));
      return { checks: { "every dab in its place": dabs.every((d) => isNear(d)), "the oval in its place": isNear(oval), "the ramp in its place": ramp.every((x) => isNear(x, RAMP_NEAR)) }, detail: { dabs, oval, ramp, lens, picture: [painted.width, painted.height] } };
    });
  }
  await step(c, "the photo is put back", async () => {
    const r = answered(await call(c.tools, "lr_apply_snapshot", { uuid: raw, snapshot_id: start, confirm: true }));
    return { checks: { "no mask is left": ((await settingsOf(c, raw))["MaskGroupBasedCorrections"] as unknown[] | undefined ?? []).length === 0 }, detail: r["uuid"] };
  });
}
