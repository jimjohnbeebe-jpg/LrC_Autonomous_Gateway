// `npm run changemap:check` (GitHub issue #400, first slice): return_image "change_map" on mask passes in Lightroom.
// Set-up, needs and results folder: photo-check.ts. It asks nothing. Report: docs\reports\phase11\CHANGE-MAP-400.md.

import { call, step, type Json } from "./library-check.js";
import { callShown, runPhotoCheck, type PhotoCheck } from "./photo-check.js";

type Box = { x: number; y: number; w: number; h: number };
type Shown = { shown?: boolean; reason?: string; box?: Box; changed_pct?: number; strength?: number };

const OVAL = { left: 0.1, top: 0.35, right: 0.4, bottom: 0.65, feather: 50 };
const MOVED = { ...OVAL, left: 0.6, right: 0.9 };
/** Whether `inner` lies inside `outer`, with room for the soft edge: on 16.1 an oval at feather 50 changed 0.032 above and 0.033 below its geometry [reported by the check run of 2026-12-28]. */
const within = (inner: Box | undefined, outer: Box): boolean =>
  inner !== undefined && inner.x >= outer.x - 0.04 && inner.y >= outer.y - 0.04 && inner.x + inner.w <= outer.x + outer.w + 0.04 && inner.y + inner.h <= outer.y + outer.h + 0.04;

async function run(c: PhotoCheck): Promise<void> {
  const uuid = c.uuids[0] as string;
  let session = "";
  const begin = async (guardrails?: Json): Promise<Json> => {
    await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    const j = await call(c.tools, "lr_begin_session", { max_passes: 8, return_image: "none", ...(guardrails ? { guardrails } : {}) });
    session = String(j["session_id"] ?? "");
    return j;
  };
  const pass = async (name: string, file: string, args: Json): Promise<{ json: Json; map: Shown; image: boolean }> => {
    const { json, image } = await callShown(c.tools, name, { session_id: session, rationale: "changemap:check", return_image: "change_map", ...args });
    if (image) c.save(file, image);
    return { json, map: (json["change_map"] as Shown | undefined) ?? {}, image: image !== null };
  };
  let id = "";
  await step(c, "a radial mask: the red is where the mask is", async () => {
    const begun = await begin({ clip_high_pct: 100, clip_low_pct: 100 });
    const p = await pass("lr_create_mask", "radial.jpg", { kind: "radial", name: "AVG map oval", geometry: OVAL, sliders: { "local.exposure": 1 } });
    id = String((p.json["mask"] as Json | undefined)?.["id"] ?? "");
    return { checks: { "a map was returned": p.map.shown === true && p.image, "its box lies in the mask's": within(p.map.box, { x: 0.1, y: 0.35, w: 0.3, h: 0.3 }), "it fills more than a third of the mask": (p.map.changed_pct ?? 0) > 2.3 }, detail: { begun, ...p } };
  });
  await step(c, "the mask moved: its old and its new place", async () => {
    const p = await pass("lr_edit_mask", "moved.jpg", { mask_id: id, geometry: MOVED });
    return { checks: { "the box spans both places": p.map.shown === true && (p.map.box?.x ?? 1) < 0.25 && (p.map.box?.x ?? 0) + (p.map.box?.w ?? 0) > 0.75 }, detail: p };
  });
  await step(c, "a mask with no sliders: too small to show", async () => {
    const p = await pass("lr_create_mask", "nothing.jpg", { kind: "linear", name: "AVG map empty", geometry: { zero: { x: 0.5, y: 0.5 }, full: { x: 0.5, y: 0.2 } } });
    return { checks: { "it says so": p.map.shown === false && /too small/.test(p.map.reason ?? ""), "the photo is returned": p.image }, detail: p };
  });
  await step(c, "a Sky mask", async () => {
    const p = await pass("lr_create_mask", "sky.jpg", { kind: "sky", name: "AVG map sky", sliders: { "local.exposure": -0.5 } });
    return { checks: { "a map was returned": p.map.shown === true && p.image, "it is not the whole picture": (p.map.changed_pct ?? 100) < 98 }, detail: p };
  });
  await step(c, "a brush", async () => {
    const p = await pass("lr_create_mask", "brush.jpg", { kind: "brush", name: "AVG map brush", geometry: { strokes: [{ points: [{ x: 0.2, y: 0.85 }, { x: 0.8, y: 0.85 }], radius: 0.04 }] }, sliders: { "local.exposure": 1 } });
    return { checks: { "a map was returned": p.map.shown === true && p.image, "its box is the stroke's": within(p.map.box, { x: 0.1, y: 0.7, w: 0.8, h: 0.3 }) }, detail: p };
  });
  await step(c, "a pass the guardrail undoes", async () => {
    const ended = await call(c.tools, "lr_end_session", { session_id: session, outcome: "revert" });
    await begin({ clip_high_pct: 1, clip_low_pct: 100 });
    const p = await pass("lr_create_mask", "undone.jpg", { kind: "linear", name: "AVG map bright", geometry: { zero: { x: 0.5, y: 0.98 }, full: { x: 0.5, y: 0.9 } }, sliders: { "local.exposure": 4 } });
    const reverted = await call(c.tools, "lr_end_session", { session_id: session, outcome: "revert" });
    return { checks: { "the pass was undone": p.json["undone"] !== undefined, "the map says so": p.map.shown === false && /undone/.test(p.map.reason ?? "") }, detail: { ended, ...p, reverted } };
  });
}

runPhotoCheck({ name: "changemap:check", title: "Change map check", files: ["20260906-_OZ80005.NEF"], lightroom: "15.0", run });
