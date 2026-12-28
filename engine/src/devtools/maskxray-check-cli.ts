// `npm run maskxray:check` (GitHub issue #400): lr_inspect_mask in Lightroom. Set-up, needs and results folder:
// photo-check.ts. It asks nothing. Report: docs\reports\phase11\MASK-XRAY-400.md.

import { call, step, type Json } from "./library-check.js";
import { callShown, runPhotoCheck, type PhotoCheck } from "./photo-check.js";

type Box = { x: number; y: number; w: number; h: number };
type Shape = { covered_pct?: number; full_pct?: number; soft_pct?: number; box?: Box | null; unsure_pct?: number };
type Fault = { visible: number; share_pct: number } | null | undefined;
type Edge = { checked?: boolean; verdict?: string; reason?: string; halo?: Fault; spill?: Fault };

/** Full strength below y 0.7, nothing above 0.3: 68 % of the picture is over 5 % strength, 32 % at 95 % and up. */
const RAMP = { zero: { x: 0.5, y: 0.3 }, full: { x: 0.5, y: 0.7 } };
const OVAL = { left: 0.2, top: 0.25, right: 0.6, bottom: 0.75, feather: 50 };
const near = (a: number | undefined, b: number, by: number): boolean => a !== undefined && Math.abs(a - b) <= by;
const worst = (e: Edge): number => Math.max(0, ...[e.halo, e.spill].map((f) => f?.visible ?? 0));

async function run(c: PhotoCheck): Promise<void> {
  const uuid = c.uuids[0] as string;
  const settings = async (): Promise<string> => JSON.stringify((await c.client.request("get_settings", { photo_uuid: uuid })).settings);
  /** Masks made or changed in a session of their own, which is kept: lr_inspect_mask runs between sessions. */
  const edit = async (passes: Array<[string, Json]>): Promise<{ ids: string[]; answers: Json[] }> => {
    await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const begun = await call(c.tools, "lr_begin_session", { max_passes: 10, return_image: "none", guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const answers: Json[] = [begun];
    for (const [name, args] of passes) answers.push(await call(c.tools, name, { session_id: begun["session_id"], rationale: "maskxray:check", return_image: "none", ...args }));
    answers.push(await call(c.tools, "lr_end_session", { session_id: begun["session_id"], outcome: "accept" }));
    return { ids: answers.map((a) => String((a["mask"] as Json | undefined)?.["id"] ?? "")).filter((id) => id !== ""), answers };
  };
  const look = async (file: string, mask_id: string): Promise<{ json: Json; shape: Shape; edge: Edge; checks: Record<string, boolean>; seconds: number }> => {
    const before = await settings();
    const started = performance.now();
    const { json, image } = await callShown(c.tools, "lr_inspect_mask", { uuid, mask_id });
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    if (image) c.save(file, image);
    return {
      json, seconds,
      shape: (json["shape"] as Shape | undefined) ?? {},
      edge: (json["edge"] as Edge | undefined) ?? {},
      checks: { "a picture came back": image !== null, "the temporary copy is gone": json["left_behind"] === undefined && Array.isArray(json["copies_removed"]) && json["copies_removed"].length === 1, "the photo's settings are unchanged": (await settings()) === before },
    };
  };
  const ids: Record<string, string> = {};
  await step(c, "four masks: linear, radial, brush, sky", async () => {
    const made = await edit([
      ["lr_create_mask", { kind: "linear", name: "AVG xray ramp", geometry: RAMP, sliders: { "local.exposure": 0.3 } }],
      ["lr_create_mask", { kind: "radial", name: "AVG xray oval", geometry: OVAL, sliders: { "local.exposure": 0.3 } }],
      ["lr_create_mask", { kind: "brush", name: "AVG xray brush", geometry: { strokes: [{ points: [{ x: 0.2, y: 0.85 }, { x: 0.8, y: 0.85 }], radius: 0.04 }] }, sliders: { "local.exposure": 0.3 } }],
      ["lr_create_mask", { kind: "sky", name: "AVG xray sky", sliders: { "local.exposure": -1.5 } }],
    ]);
    ["ramp", "oval", "brush", "sky"].forEach((name, i) => void (ids[name] = made.ids[i] ?? ""));
    return { checks: { "all four were made": made.ids.length === 4 }, detail: made };
  });
  await step(c, "the linear mask: its share of the picture is the one its geometry gives", async () => {
    const r = await look("ramp.jpg", ids["ramp"] ?? "");
    return { checks: { ...r.checks, "reaches 68 % of the picture, within 4": near(r.shape.covered_pct, 68, 4), "at full strength on 32 %, within 5": near(r.shape.full_pct, 32, 5), "a soft edge is not checked": r.edge.checked === false }, detail: r };
  });
  await step(c, "the radial mask: its box", async () => {
    const r = await look("oval.jpg", ids["oval"] ?? "");
    const b = r.shape.box;
    return { checks: { ...r.checks, "lies in the oval's box": near(b?.x, OVAL.left, 0.04) && near(b?.y, OVAL.top, 0.05) && near((b?.x ?? 0) + (b?.w ?? 0), OVAL.right, 0.04) && near((b?.y ?? 0) + (b?.h ?? 0), OVAL.bottom, 0.05) }, detail: r };
  });
  await step(c, "the brush: its stroke", async () => {
    const r = await look("brush.jpg", ids["brush"] ?? "");
    const b = r.shape.box;
    return { checks: { ...r.checks, "from the left to the right end of the stroke": near(b?.x, 0.17, 0.06) && near((b?.x ?? 0) + (b?.w ?? 0), 0.83, 0.06), "a band around y 0.85": near((b?.y ?? 0) + (b?.h ?? 0) / 2, 0.85, 0.05) }, detail: r };
  });
  let sky: Awaited<ReturnType<typeof look>> | null = null;
  await step(c, "the sky mask at -1.5: its shape, and its edge", async () => {
    sky = await look("sky.jpg", ids["sky"] ?? "");
    return { checks: { ...sky.checks, "it is not empty and not everything": (sky.shape.covered_pct ?? 0) > 1 && (sky.shape.covered_pct ?? 100) < 99, "the edge has an answer": sky.edge.checked !== undefined }, detail: sky };
  });
  await step(c, "the sky mask at -0.3: less to see at its edge", async () => {
    const edited = await edit([["lr_edit_mask", { mask_id: ids["sky"], sliders: { "local.exposure": -0.3 } }]]);
    const r = await look("sky-weak.jpg", ids["sky"] ?? "");
    const was = sky as Awaited<ReturnType<typeof look>> | null;
    return { checks: { ...r.checks, "the same shape": near(r.shape.covered_pct, was?.shape.covered_pct ?? -100, 1), "no worse an edge": worst(r.edge) <= worst(was?.edge ?? {}) }, detail: { edited, ...r } };
  });
}

runPhotoCheck({ name: "maskxray:check", title: "Mask X-ray check", files: ["20260906-_OZ80005.NEF"], lightroom: "15.0", run });
