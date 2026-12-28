// lr_review_renders (issue #407): chosen passes of the open edit, or of the last one, side by side in one grid, from the
// renders kept in memory (renders.ts). No Lightroom call and no pass used, so it answers while Lightroom is busy or a
// step waits for the user's approval. A part of the photo can be compared in every version: its box is given in the photo as
// it is now, and follows the passes' crops back.

import type { PassEntry } from "../log/index.js";
import { ToolError } from "../mcp/errors.js";
import type { RegionBox } from "../metrics/index.js";
import type { CropView } from "../params/index.js";
import { contactSheet, cropRegion } from "../preview/index.js";
import type { KeptRender, PassRef } from "./renders.js";
import type { Session, SessionOutput, TargetId } from "./types.js";

export const MAX_REVIEW = 9;
const SHEET_LONG_EDGE = 2000;

export type ReviewArgs = {
  session_id?: string | undefined;
  target?: TargetId | undefined;
  versions?: Array<{ target?: TargetId | undefined; pass: PassRef | "latest" }> | undefined;
  region?: RegionBox | undefined;
};
type Missing = { target: TargetId; pass: PassRef | "latest"; reason: string };
type Cell = { jpeg: Buffer; label: string; json: Record<string, unknown> };

const passesOf = (s: Session, target: TargetId): PassEntry[] => s.log.passes.filter((p) => p.target === target);

/** The crop a render shows, when the photo was cropped during the edit; null when it never was (or was only before it). */
export function cropAt(passes: readonly PassEntry[], pass: PassRef): CropView | null {
  const crops = passes.filter((p) => p.crop);
  const before = crops.filter((p) => pass !== "original" && p.n <= pass).at(-1);
  return before?.crop?.after ?? crops[0]?.crop?.before ?? null;
}

/**
 * `box` of a render cropped to `from`, in a render cropped to `to` (params CropView: the box before the turn, the turn and
 * the aspect), as the upright box that holds it, cut at the edge; null when nothing of it is in `to`.
 */
export function throughCrops(box: RegionBox, from: CropView, to: CropView): RegionBox | null {
  const k = (from.aspect * from.box.h) / from.box.w; // the uncropped photo's width over its height
  const turn = (v: { x: number; y: number }, degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    return { x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) };
  };
  const centre = (c: CropView) => ({ x: (c.box.x + c.box.w / 2) * k, y: c.box.y + c.box.h / 2 });
  const [a, b] = [centre(from), centre(to)];
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
    const p = turn({ x: (box.x + u! * box.w - 0.5) * from.box.w * k, y: (box.y + v! * box.h - 0.5) * from.box.h }, from.angle);
    const q = turn({ x: p.x + a.x - b.x, y: p.y + a.y - b.y }, -to.angle);
    return { x: q.x / (to.box.w * k) + 0.5, y: q.y / to.box.h + 0.5 };
  });
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  const [xs, ys] = [corners.map((p) => clamp(p.x)), corners.map((p) => clamp(p.y))];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
  return w > 1e-6 && h > 1e-6 ? { x, y, w, h } : null;
}

export async function reviewRenders(s: Session | null, args: ReviewArgs): Promise<SessionOutput> {
  if (!s || (args.session_id !== undefined && args.session_id !== s.id)) {
    throw new ToolError(
      "SESSION_NOT_ACTIVE",
      `${args.session_id ? `No renders are kept of session ${args.session_id}` : "No edit has renders to look at"}: only the open edit's, or the last one's until the next begins or the engine restarts. ` +
        "lr_get_session_log has every pass's numbers and settings.",
      false,
      { session_id: args.session_id ?? null, kept_session_id: s?.id ?? null },
    );
  }
  const target = args.target ?? s.active.id;
  const missing: Missing[] = [];
  const cells: Cell[] = [];
  for (const v of args.versions ?? everyPass(s, target)) {
    const found = find(s, v.target ?? target, v.pass);
    if ("reason" in found) {
      missing.push(found);
      continue;
    }
    if (cells.some((c) => c.json["target"] === found.target && c.json["pass"] === found.pass)) continue;
    const cell = await cellOf(s, found, args.region ? { box: args.region, target } : null);
    if ("reason" in cell) missing.push(cell);
    else cells.push(cell);
  }
  if (cells.length === 0) throw new ToolError("INVALID_ARGUMENTS", `None of these versions can be shown: ${missing.map((m) => `${nameOf(s, m.target, m.pass)}: ${m.reason}`).join("; ")}.`, false, { missing, available: available(s) });
  const sheet = await contactSheet(cells.map((c, i) => ({ image: c.jpeg, label: `${i + 1} ${c.label}` })), { longEdge: SHEET_LONG_EDGE, quality: s.quality });
  const shown = args.versions === undefined && passesOf(s, target).length + 1 > MAX_REVIEW;
  const json = {
    session_id: s.id,
    session_open: s.log.outcome === null,
    versions: cells.map((c, i) => ({ n: i + 1, ...c.json })),
    ...(missing.length > 0 ? { missing } : {}),
    ...(args.region ? { region: { ...args.region, note: `The box is in ${s.variants.length > 0 ? `photo ${target}` : "the photo"} as it is now, and is found again in each version through the edit's crops.` } } : {}),
    ...(shown ? { note: `The edit has more passes than fit: the original, the latest and passes between them. Name others in \`versions\` (\`available\`).` } : {}),
    available: available(s),
    sheet: { width: sheet.width, height: sheet.height, cols: sheet.cols, rows: sheet.rows },
  };
  return { json, image: sheet.jpeg, log: { session_id: s.id, versions: cells.map((c) => c.label), missing: missing.length, kept_bytes: s.renders.bytes() } };
}

/** The original, every pass kept and the latest; thinned evenly to MAX_REVIEW, both ends kept. */
function everyPass(s: Session, target: TargetId): Array<{ target: TargetId; pass: PassRef }> {
  const all = s.renders.of(target).map((k) => ({ target, pass: k.pass }));
  if (all.length <= MAX_REVIEW) return all;
  return Array.from({ length: MAX_REVIEW }, (_, i) => all[Math.round((i * (all.length - 1)) / (MAX_REVIEW - 1))]!);
}

const available = (s: Session): Array<{ target: TargetId; passes: PassRef[] }> =>
  [s.master, ...s.variants].map((t) => ({ target: t.id, passes: s.renders.of(t.id).map((k) => k.pass) })).filter((a) => a.passes.length > 0);

function find(s: Session, target: TargetId, pass: PassRef | "latest"): KeptRender | Missing {
  const kept = pass === "latest" ? s.renders.of(target).at(-1) : s.renders.get(target, pass);
  if (kept) return kept;
  if (![s.master, ...s.variants].some((t) => t.id === target)) return { target, pass, reason: "the edit has no such photo" };
  if (pass !== "latest" && s.renders.wasDropped(target, pass)) return { target, pass, reason: "its picture was let go to stay within the memory limit; lr_get_session_log has its numbers" };
  return { target, pass, reason: "the edit has no such pass" };
}

const nameOf = (s: Session, target: TargetId, pass: PassRef | "latest"): string =>
  `${s.variants.length > 0 ? `${target} ` : ""}${typeof pass === "number" ? `pass ${pass}` : pass}`;

async function cellOf(s: Session, r: KeptRender, region: { box: RegionBox; target: TargetId } | null): Promise<Cell | Missing> {
  const passes = passesOf(s, r.target);
  const entry = r.pass === "original" ? null : (passes.findLast((p) => p.n === r.pass) ?? null);
  const crop = cropAt(passes, r.pass);
  let jpeg = r.jpeg;
  let cut: Record<string, unknown> = {};
  if (region) {
    const own = passesOf(s, region.target);
    // A revert put the crop the edit began with back on the photo (Greptile, PR #437).
    const putBack = region.target === "master" && s.log.revert !== null && !s.log.revert.differing.includes("crop");
    const from = cropAt(own, putBack ? "original" : (own.at(-1)?.n ?? "original"));
    // A photo never cropped in the edit has the crop the edit began with, as the other's first `before` says.
    const start = cropAt(own, "original") ?? cropAt(passes, "original");
    const box = start ? throughCrops(region.box, from ?? start, crop ?? start) : region.box;
    if (!box) return { target: r.target, pass: r.pass, reason: "the box lies outside this version's crop" };
    const part = await cropRegion(r.jpeg, box, { longEdge: SHEET_LONG_EDGE, quality: s.quality });
    jpeg = part.jpeg;
    cut = { region_px: { width: part.width, height: part.height } };
  }
  const undone = entry?.guardrail_actions.find((a) => a.kind === "reverted");
  const metrics = entry?.metrics_after ?? passes[0]?.metrics_before ?? null;
  const cropped = crop !== null && JSON.stringify(crop) !== JSON.stringify(cropAt(passes, "original"));
  const label = `${nameOf(s, r.target, r.pass)}${undone ? " (undone)" : ""}${cropped ? " (cropped)" : ""}`;
  return {
    jpeg,
    label,
    json: {
      label,
      target: r.target,
      pass: r.pass,
      ...(entry ? { kind: entry.kind, rationale: entry.rationale } : { kind: "original" }),
      ...(undone ? { undone: { reason: undone.reason, note: "This pass was undone: the picture is the photo as the pass left it, with its changes taken back." } } : {}),
      ...(cropped ? { crop } : {}),
      preview_hash: r.hash,
      ...cut,
      ...(metrics ? { metrics: { luma_mean: metrics.luma_mean, clip_high_pct: metrics.clip_high_pct, clip_low_pct: metrics.clip_low_pct } } : {}),
    },
  };
}
