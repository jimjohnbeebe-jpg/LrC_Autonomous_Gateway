// `npm run maskxray:check` (GitHub issue #400): lr_inspect_mask in Lightroom. Set-up, needs and results folder:
// photo-check.ts. It asks nothing. Report: docs\reports\phase11\MASK-XRAY-400.md.

import sharp from "sharp";
import { call, step, type Json } from "./library-check.js";
import { changedSettings, firstChange, settledSettings } from "./photo-settings.js";
import { evenness, type Evenness } from "./matte-evenness.js";
import { callShown, runPhotoCheck, type PhotoCheck } from "./photo-check.js";

type Box = { x: number; y: number; w: number; h: number };
type Shape = { covered_pct?: number; full_pct?: number; soft_pct?: number; box?: Box | null; unsure_pct?: number };
type Fault = { visible: number; share_pct: number } | null | undefined;
type Edge = { checked?: boolean; verdict?: string; reason?: string; halo?: Fault; spill?: Fault };

/** Nothing above y 0.3, full strength below 0.7, half midway; how it rises in between is Lightroom's own. */
const RAMP = { zero: { x: 0.5, y: 0.3 }, full: { x: 0.5, y: 0.7 } };
const OVAL = { left: 0.2, top: 0.25, right: 0.6, bottom: 0.75 };
const near = (a: number | undefined, b: number, by: number): boolean => a !== undefined && Math.abs(a - b) <= by;
const worst = (e: Edge): number => Math.max(0, ...[e.halo, e.spill].map((f) => f?.visible ?? 0));

type Rows = { mean: number[]; uneven: number[]; even: (line: (x: number, y: number) => number) => Evenness };
/** How much of the picture may be off its line: a few cells at the photo's own edges [inference]. */
const MAX_OFF_PCT = 0.1;
/** The strength in each row of the black and white panel: its mean, and how much it varies along the row (standard deviation). */
async function rowsOf(image: Buffer, json: Json): Promise<Rows> {
  const p = ((json["image"] as Json)["panels"] as Array<{ left: number; top: number; width: number; height: number }>)[0]!;
  const { data, info } = await sharp(image).extract({ left: p.left, top: p.top, width: p.width, height: p.height }).greyscale().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  const strength = Float32Array.from({ length: info.width * info.height }, (_, i) => (data[i * info.channels] as number) / 255);
  const rows: Rows = { mean: [], uneven: [], even: (line) => evenness(strength, info.width, info.height, line) };
  for (let y = 0; y < info.height; y++) {
    const row = strength.subarray(y * info.width, (y + 1) * info.width);
    const mean = row.reduce((a, b) => a + b, 0) / row.length;
    rows.mean.push(mean);
    rows.uneven.push(Math.sqrt(row.reduce((a, b) => a + (b - mean) ** 2, 0) / row.length));
  }
  return rows;
}

async function run(c: PhotoCheck): Promise<void> {
  const uuid = c.uuids[0] as string;
  await firstChange(c.client, uuid);
  /** Masks made or changed in a session of their own, which is kept: lr_inspect_mask runs between sessions. */
  const edit = async (passes: Array<[string, Json]>): Promise<{ ids: string[]; answers: Json[] }> => {
    await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const begun = await call(c.tools, "lr_begin_session", { max_passes: 10, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const answers: Json[] = [begun];
    for (const [name, args] of passes) answers.push(await call(c.tools, name, { session_id: begun["session_id"], rationale: "maskxray:check", return_image: "none", ...args }));
    answers.push(await call(c.tools, "lr_end_session", { session_id: begun["session_id"], outcome: "accept" }));
    return { ids: answers.map((a) => String((a["mask"] as Json | undefined)?.["id"] ?? "")).filter((id) => id !== ""), answers };
  };
  const look = async (file: string, mask_id: string): Promise<{ json: Json; rows: Rows | null; shape: Shape; edge: Edge; changed: Json; checks: Record<string, boolean>; seconds: number }> => {
    const before = await settledSettings(c.client, uuid);
    const started = performance.now();
    const { json, image } = await callShown(c.tools, "lr_inspect_mask", { uuid, mask_id });
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    if (image) c.save(file, image);
    const changed = changedSettings(before, await settledSettings(c.client, uuid));
    return {
      json, seconds, changed,
      rows: image && json["image"] ? await rowsOf(image, json) : null,
      shape: (json["shape"] as Shape | undefined) ?? {},
      edge: (json["edge"] as Edge | undefined) ?? {},
      checks: { "a picture came back": image !== null, "the temporary copy is gone": json["left_behind"] === undefined && Array.isArray(json["copies_removed"]) && json["copies_removed"].length === 1, "the photo's settings are unchanged": Object.keys(changed).length === 0 },
    };
  };
  const ids: Record<string, string> = {};
  await step(c, "five masks: linear, two radial, brush, sky", async () => {
    const made = await edit([
      ["lr_create_mask", { kind: "linear", name: "AVG xray ramp", geometry: RAMP, sliders: { "local.exposure": 0.3 } }],
      ["lr_create_mask", { kind: "radial", name: "AVG xray hard oval", geometry: { ...OVAL, feather: 0 }, sliders: { "local.exposure": 0.3 } }],
      ["lr_create_mask", { kind: "radial", name: "AVG xray oval", geometry: { ...OVAL, feather: 50 }, sliders: { "local.exposure": 0.3 } }],
      ["lr_create_mask", { kind: "brush", name: "AVG xray brush", geometry: { strokes: [{ points: [{ x: 0.2, y: 0.85 }, { x: 0.8, y: 0.85 }], radius: 0.04 }] }, sliders: { "local.exposure": 0.3 } }],
      ["lr_create_mask", { kind: "sky", name: "AVG xray sky", sliders: { "local.exposure": -1.5 } }],
    ]);
    ["ramp", "hard oval", "oval", "brush", "sky"].forEach((name, i) => void (ids[name] = made.ids[i] ?? ""));
    return { checks: { "all five were made": made.ids.length === 5 }, detail: made };
  });
  await step(c, "the linear mask: as strong along each row, whatever the photo shows there", async () => {
    const { rows, ...r } = await look("ramp.jpg", ids["ramp"] ?? "");
    const { mean, uneven } = rows ?? { mean: [], uneven: [] };
    const patches = rows?.even((_x, y) => y) ?? null;
    const at = (y: number): number => mean[Math.round(y * (mean.length - 1))] ?? NaN;
    const spread = [...uneven].sort((a, b) => a - b)[Math.floor(uneven.length * 0.95)] ?? 1;
    const half = mean.findIndex((m) => m >= 0.5) / mean.length;
    const strength = Object.fromEntries([0.28, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.72].map((y) => [y, Math.round(at(y) * 1000) / 1000]));
    return {
      checks: { ...r.checks, "nothing above its start": at(0.28) <= 0.04, "half midway, within 0.02": near(half, 0.5, 0.02), "full below its end": at(0.72) >= 0.96, "varies along a row by less than 0.05": spread < 0.05, "no patches: every place as strong as its row": patches !== null && patches.off_pct <= MAX_OFF_PCT, "a soft edge is not checked": r.edge.checked === false },
      detail: { ...r, strength, half, spread, patches },
    };
  });
  /** How far each side of the measured box lies outside the oval's. */
  const beyond = (b: Box | null | undefined): number[] => (b ? [OVAL.left - b.x, OVAL.top - b.y, b.x + b.w - OVAL.right, b.y + b.h - OVAL.bottom].map((v) => Math.round(v * 1000) / 1000) : []);
  await step(c, "the radial mask with a hard edge: its box", async () => {
    const { rows: _rows, ...r } = await look("hard-oval.jpg", ids["hard oval"] ?? "");
    const sides = beyond(r.shape.box);
    return { checks: { ...r.checks, "each side within 0.02 of the oval's": sides.length === 4 && sides.every((v) => Math.abs(v) <= 0.02) }, detail: { ...r, beyond: sides } };
  });
  // How far a feather reaches is Lightroom's own, so its box is only recorded. That it is as strong all along an oval around its middle is [inference].
  await step(c, "the radial mask with feather 50: its picture", async () => {
    const { rows, ...r } = await look("oval.jpg", ids["oval"] ?? "");
    const [across, down] = [(OVAL.right - OVAL.left) / 2, (OVAL.bottom - OVAL.top) / 2];
    const patches = rows?.even((x, y) => Math.hypot((x - OVAL.left - across) / across, (y - OVAL.top - down) / down) / 2) ?? null;
    return { checks: { ...r.checks, "it has a soft edge": (r.shape.soft_pct ?? 0) > 5, "no patches: every place as strong as its oval": patches !== null && patches.off_pct <= MAX_OFF_PCT }, detail: { ...r, beyond: beyond(r.shape.box), patches } };
  });
  await step(c, "the brush: its stroke", async () => {
    const { rows: _rows, ...r } = await look("brush.jpg", ids["brush"] ?? "");
    const b = r.shape.box;
    return { checks: { ...r.checks, "from the left to the right end of the stroke": near(b?.x, 0.17, 0.06) && near((b?.x ?? 0) + (b?.w ?? 0), 0.83, 0.06), "a band around y 0.85": near((b?.y ?? 0) + (b?.h ?? 0) / 2, 0.85, 0.05) }, detail: r };
  });
  let sky: Awaited<ReturnType<typeof look>> | null = null;
  await step(c, "the sky mask at -1.5: its shape, and its edge", async () => {
    sky = await look("sky.jpg", ids["sky"] ?? "");
    return { checks: { ...sky.checks, "it is not empty and not everything": (sky.shape.covered_pct ?? 0) > 1 && (sky.shape.covered_pct ?? 100) < 99, "the edge has an answer": sky.edge.checked !== undefined }, detail: { ...sky, rows: undefined } };
  });
  await step(c, "the sky mask at -0.3: less to see at its edge", async () => {
    const edited = await edit([["lr_edit_mask", { mask_id: ids["sky"], sliders: { "local.exposure": -0.3 } }]]);
    const { rows: _rows, ...r } = await look("sky-weak.jpg", ids["sky"] ?? "");
    const was = sky as Awaited<ReturnType<typeof look>> | null;
    return { checks: { ...r.checks, "the same shape": near(r.shape.covered_pct, was?.shape.covered_pct ?? -100, 1), "no worse an edge": worst(r.edge) <= worst(was?.edge ?? {}) }, detail: { edited, ...r } };
  });
}

runPhotoCheck({ name: "maskxray:check", title: "Mask X-ray check", files: ["20260906-_OZ80005.NEF"], lightroom: "15.0", run });
