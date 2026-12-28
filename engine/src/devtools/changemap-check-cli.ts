// `npm run changemap:check` (GitHub issue #400, first slice): return_image "change_map" on mask passes in Lightroom.
// Set-up, needs and results folder: photo-check.ts. It asks nothing. Report: docs\reports\phase11\CHANGE-MAP-400.md.

import { call, step, type Json } from "./library-check.js";
import { callShown, runPhotoCheck, type PhotoCheck } from "./photo-check.js";

type Box = { x: number; y: number; w: number; h: number };
type Shown = { shown?: boolean; reason?: string; box?: Box; changed_pct?: number; strength?: number };

const OVAL = { left: 0.1, top: 0.35, right: 0.4, bottom: 0.65, feather: 0 };
const AREA: Box = { x: 0.1, y: 0.35, w: 0.3, h: 0.3 };
const MOVED = { ...OVAL, left: 0.6, right: 0.9 };
/**
 * How far an edge with no feather may be off: the preview is 1600 px wide, about 1067 high, and JPEG smears a colour edge
 * over up to 16 px, the map's own averaging over 3 more: 19 of 1067 is 0.018 [inference].
 */
const EDGE = 0.02;
/** How far each side of `inner` lies outside `outer` (negative: inside it). */
const beyond = (inner: Box, outer: Box): number[] => [outer.x - inner.x, outer.y - inner.y, inner.x + inner.w - outer.x - outer.w, inner.y + inner.h - outer.y - outer.h];
const within = (inner: Box | undefined, outer: Box): boolean => inner !== undefined && beyond(inner, outer).every((d) => d <= EDGE);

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
  // How far a feathered edge shows is Lightroom's: 0.030 to 0.043 past this oval on 16.1 [reported by the check runs of
  // 2026-12-28]. It is written down here, not judged; the oval without a feather is.
  await step(c, "a feathered radial mask: a picture to look at", async () => {
    const begun = await begin({ clip_high_pct: 100, clip_low_pct: 100 });
    const p = await pass("lr_create_mask", "feathered.jpg", { kind: "radial", name: "AVG map soft", geometry: { ...OVAL, feather: 50 }, sliders: { "local.exposure": 1 } });
    const gone = await pass("lr_delete_mask", "deleted.jpg", { mask_id: String((p.json["mask"] as Json | undefined)?.["id"] ?? "") });
    return { checks: { "a map was returned": p.map.shown === true && p.image, "it fills more than a third of the mask": (p.map.changed_pct ?? 0) > 2.3, "the mask is gone again": gone.json["code"] === undefined }, detail: { begun, beyond: p.map.box ? beyond(p.map.box, AREA) : null, ...p, gone: gone.json } };
  });
  await step(c, "a radial mask with a hard edge: the red is where the mask is", async () => {
    const p = await pass("lr_create_mask", "radial.jpg", { kind: "radial", name: "AVG map oval", geometry: OVAL, sliders: { "local.exposure": 1 } });
    id = String((p.json["mask"] as Json | undefined)?.["id"] ?? "");
    const off = p.map.box ? beyond(p.map.box, AREA) : null;
    return { checks: { "a map was returned": p.map.shown === true && p.image, "every side of its box is the mask's": off !== null && off.every((d) => Math.abs(d) <= EDGE), "it fills most of the oval": (p.map.changed_pct ?? 0) > 5.5 }, detail: { beyond: off, ...p } };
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
