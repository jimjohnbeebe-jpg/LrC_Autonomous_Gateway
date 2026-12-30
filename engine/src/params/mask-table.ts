// The mask table of getDevelopSettings() (GitHub issue #59, PR C step 2): the only file that names
// its fields (rule 03). Every field and type string below comes from Jim's masks captures on LrC
// 15.6, never from documentation [handle: docs\reports\phase6\masks-capture\3_dump-1.json, the
// five-entry table (linear, radial, sky, subject, luminance); capture2-templates.json, the background
// entry]; engine\tests\params-mask-table.test.ts checks that each constant appears in those files.
//
// What the captures established [handle: docs\reports\phase6\masks-capture.md "Numbers"; check.json]:
//   - the table is an array of corrections, each with its components in CorrectionMasks; two reads
//     give identical tables, ids included, and the unchanged table written back reads back identical;
//   - new entries with fresh ids in the captured formats are taken; geometry, CorrectionName and
//     CorrectionActive write and read back; writing the array without an entry deletes just it;
//   - a photo without masks may have no table at all [inference: the S5 dump of a photo without masks
//     has none, masks-capture.md pre-run finding 2]: absent, [] and {} count as the same here.
// The local sliders' scales are capture 2's [handle: capture2-calibration.json `fields`]: the panel
// shows scale x stored, offset 0. LocalToningHue is pinned 1:1 in degrees [stated: Jim, 2026-10-03,
// "Pin 1:1, verify in final check (Recommended)"]; that it is 1:1 is [inference] (capture 2 flagged it).

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AI_KIND_DATA, type AiKind } from "./mask-ai-kinds.js";

export type { AiKind } from "./mask-ai-kinds.js";

/** The top-level key [handle: docs\reports\phase6\masks-capture\check.json `3_dumps.mask_key`]. */
export const MASK_TABLE_KEY = "MaskGroupBasedCorrections";

/** A correction's fields, and its `What`. */
export const C = {
  what: "What",
  id: "CorrectionID",
  syncId: "CorrectionSyncID",
  name: "CorrectionName",
  active: "CorrectionActive",
  amount: "CorrectionAmount",
  refX: "CorrectionReferenceX",
  refY: "CorrectionReferenceY",
  masks: "CorrectionMasks",
  refineSaturation: "LocalCurveRefineSaturation",
  // Point Color swatches, as Lightroom stored Jim's [handle: docs\reports\phase8\probes\kinds.json "Mountains"] (mask-point-colors.ts).
  pointColors: "LocalPointColors",
} as const;
export const CORRECTION = "Correction";
/** Older-process sliders every captured correction carries at 0: kept as they are, never offered. */
export const CARRIED = ["LocalExposure", "LocalContrast", "LocalClarity", "LocalBrightness"] as const;

/** A component's fields (CorrectionMasks entries). */
export const M = { what: "What", id: "MaskID", syncId: "MaskSyncID", name: "MaskName", active: "MaskActive", inverted: "MaskInverted", blend: "MaskBlendMode", value: "MaskValue" } as const;
export const WHAT = { linear: "Mask/Gradient", radial: "Mask/CircularGradient", image: "Mask/Image", range: "Mask/RangeMask", aggregate: "Mask/Aggregate", paint: "Mask/Paint" } as const;
export const LINEAR = { zeroX: "ZeroX", zeroY: "ZeroY", fullX: "FullX", fullY: "FullY" } as const;
export const RADIAL = { top: "Top", left: "Left", bottom: "Bottom", right: "Right", angle: "Angle", feather: "Feather", midpoint: "Midpoint", roundness: "Roundness", flipped: "Flipped", version: "Version" } as const;
/**
 * ErrorReason: Lightroom added it, 0, to every AI entry written in capture 3 [handle: docs\reports\phase6\masks-capture\capture3-4_people_entire.json `after_write`].
 * InstanceIDs, InstanceID, InstanceBounds: one person's Entire Person, made by hand on a photo of two
 * people, names its person as InstanceIDs [{ InstanceID: 0 | 1 }] and carries the boxes of every person
 * Lightroom found [handle: docs\reports\phase6\masks-capture\capture4-row6_people_by_hand.json].
 */
export const IMAGE = {
  subType: "MaskSubType",
  subCategory: "MaskSubCategoryID",
  maskVersion: "MaskVersion",
  digest: "MaskDigest",
  referencePoint: "ReferencePoint",
  errorReason: "ErrorReason",
  instanceIds: "InstanceIDs",
  instanceId: "InstanceID",
  instanceBounds: "InstanceBounds",
} as const;
/** An InstanceBounds box, in 0-1 of the photo [handle: same file]. */
export const BOX = { top: "Top", left: "Left", bottom: "Bottom", right: "Right" } as const;
export const RANGE = {
  holder: "CorrectionRangeMask",
  lumRange: "LumRange",
  type: "Type",
  version: "Version",
  sampleType: "SampleType",
  sampleInfo: "LuminanceDepthSampleInfo",
  invert: "Invert",
  // A colour range and a brush, as Lightroom wrote them [handle: docs\reports\phase8.5\mask-carry\mask_carry_2026-10-11T22-37-39-161Z.json].
  pointModels: "PointModels",
  colorAmount: "ColorAmount",
  // In no capture here [upstream claim: Automaat PR #334]; params-mask-table.test.ts lists it as the one exception.
  depthRange: "DepthRange",
} as const;
/** A brush's fields: the Aggregate's Masks, and each Mask/Paint's [handle: the mask-carry capture above, "Brush 1"]. */
export const BRUSH = { masks: "Masks", flow: "Flow", radius: "Radius", centerWeight: "CenterWeight", dabs: "Dabs" } as const;
/**
 * Fields Lightroom computes for an AI component: the digests (new ones appeared after
 * update_ai_settings [handle: docs\reports\phase6\masks-capture\check.json `7_sky.new_digests`]) and,
 * by [inference], the photo's own fields that differ between photos (capture3-templates.json against
 * 3_dump-1.json). They are left out of the table's fingerprint and of the read-back check, so a mask
 * computing does not read as a change.
 */
export const RECOMPUTED: readonly string[] = ["MaskDigest", "InputDigest", "LocalInputDigest", "InputDigestVersion", "LocalInputDigestVersion", "ModelVersion", "Origin", "FullMaskSize", "WholeImageArea", "InstanceBounds"];
const recomputed = new Set(RECOMPUTED);
/**
 * Fields left out of the read-back check only: right after the write of capture 3's copies, Lightroom
 * read back ReferencePoint "0.500000 0.500000" and CorrectionReferenceX/Y 0.5 for a person's point,
 * and the written values again once the mask had computed; it added ErrorReason 0 [handle:
 * docs\reports\phase6\masks-capture\capture3-4_people_entire.json `written`, `after_write`, `final`].
 * ErrorReason is Lightroom's answer, which session\ai-update.ts reads. On another photo Lightroom also moved a luminance
 * range's sample point with its pin, "0 0.5 0.5" to "0 0.472721 0.191375", LumRange as written [handle:
 * docs\reports\phase11\SYNC-MASKS-274.md "Observed", photo B].
 */
export const SETTLING: readonly string[] = ["ReferencePoint", "ErrorReason", "CorrectionReferenceX", "CorrectionReferenceY", RANGE.sampleInfo];
const settling = new Set<string>(SETTLING);

/** A local slider: its stored field, the panel's scale (panel = scale x stored) and the panel's range. */
export type LocalParam = { field: string; scale: number; min: number; max: number; /** The Lightroom that has it, when newer than the others: written only when asked for. */ since?: string };
const local = (field: string, scale: number, min = -100, max = 100): LocalParam => ({ field, scale, min, max });

/** Canonical local names -> the stored field; never the same names as CANONICAL_PARAMS (a test checks it). */
export const LOCAL_PARAMS: ReadonlyMap<string, LocalParam> = new Map([
  ["local.temperature", local("LocalTemperature", 100)],
  ["local.tint", local("LocalTint", 100)],
  ["local.exposure", local("LocalExposure2012", 4, -4, 4)],
  ["local.contrast", local("LocalContrast2012", 100)],
  ["local.highlights", local("LocalHighlights2012", 100)],
  ["local.shadows", local("LocalShadows2012", 100)],
  ["local.whites", local("LocalWhites2012", 100)],
  ["local.blacks", local("LocalBlacks2012", 100)],
  ["local.texture", local("LocalTexture", 100)],
  ["local.clarity", local("LocalClarity2012", 100)],
  ["local.dehaze", local("LocalDehaze", 100)],
  ["local.hue", local("LocalHue", 180, -180, 180)],
  ["local.saturation", local("LocalSaturation", 100)],
  ["local.sharpness", local("LocalSharpness", 100)],
  ["local.noise", local("LocalLuminanceNoise", 100)],
  ["local.moire", local("LocalMoire", 100)],
  ["local.defringe", local("LocalDefringe", 100)],
  ["local.toning_hue", local("LocalToningHue", 1, 0, 360)],
  ["local.toning_saturation", local("LocalToningSaturation", 100, 0, 100)],
  ["local.grain", local("LocalGrain", 100)],
  // A mask's own Glow (issue #426): the field from a 16.1 dump, 0 there [handle: docs\reports\phase11\SDK16-BASELINE\run2\sdk16_raw-mask.json:271];
  // -100 to 100 on the panel [stated: Jim, 2026-12-27, docs\reports\phase11\GLOW-348.md]; the scale is the other sliders' [inference], checked by `npm run maskamount:check`.
  ["local.glow", { ...local("LocalGlow", 100), since: "16.0" }],
]);

const componentSchema = z.looseObject({ [M.what]: z.string() });
export const correctionSchema = z.looseObject({
  [C.what]: z.literal(CORRECTION),
  [C.id]: z.string().min(1),
  [C.masks]: z.array(componentSchema),
});
export type Correction = z.infer<typeof correctionSchema> & Record<string, unknown>;
export type Component = Record<string, unknown>;

/** A mask table the engine cannot read safely: never treated as empty, so nothing of it is written over. */
export class MaskError extends Error {
  readonly code: string;
  readonly details: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = "MaskError";
    this.code = code;
    this.details = details;
  }
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || (typeof v === "object" && Object.keys(v).length === 0);

/** The corrections of a getDevelopSettings() table: absent, [] and {} are none; anything else not an array of corrections throws MASK_TABLE_UNREADABLE. */
export function readTable(sdk: Readonly<Record<string, unknown>>): Correction[] {
  const raw = sdk[MASK_TABLE_KEY];
  if (isEmpty(raw)) return [];
  const parsed = z.array(correctionSchema).safeParse(raw);
  if (!parsed.success) {
    throw new MaskError("MASK_TABLE_UNREADABLE", `The photo's mask table is not in the form the masks captures recorded (${parsed.error.issues[0]?.message ?? "not an array"}); nothing was written.`);
  }
  return structuredClone(parsed.data) as Correction[];
}

/** JSON with object keys sorted and RECOMPUTED fields left out, so two reads of the same table give the same text. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const keys = Object.keys(v).filter((k) => !recomputed.has(k)).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** How many corrections the table holds, and its fingerprint (equal tables, equal text, RECOMPUTED fields aside; absent = [] = {}). Never throws. */
export function tableInfo(sdk: Readonly<Record<string, unknown>>): { count: number; fingerprint: string } {
  const raw = sdk[MASK_TABLE_KEY];
  if (isEmpty(raw)) return { count: 0, fingerprint: "[]" };
  return { count: Array.isArray(raw) ? raw.length : 0, fingerprint: stable(raw) };
}

/** A brush stroke's dabs as places only: Lightroom may add or drop its "r", "f" and "h" tokens [upstream claim: Automaat PR #326]. */
const dabsOf = (v: unknown): string | null => (Array.isArray(v) && v.every((t) => typeof t === "string") ? (v as string[]).filter((t) => t.startsWith("d ")).join("|") : null);

/**
 * A local adjustment written as 0 that Lightroom leaves out of the read-back: its inverted copy of a mask carries
 * LocalGlow 0 and omits it again after a write [upstream claim: Automaat PR #345, `git show f58f22e`, LrC 15.6].
 * The carried entries are written back as read (issue #121), so such a copy failed every mask pass here too
 * [inference]. Only a zero or an empty list (cleared Point Color swatches, issue #217: Lightroom left a Look's empty
 * PointColors out of the read-back [handle: LR_SDK_NOTES "Recorded in Phase 8.5 — 2026-10-10"], so the same for a
 * mask's is [inference]), only a "Local" field; anything else missing still fails.
 */
const omittedZero = (k: string, x: unknown): boolean => (x === 0 || (Array.isArray(x) && x.length === 0)) && k.startsWith("Local");

/**
 * A brush's strokes stored compressed: Lightroom read three written strokes back as `MaskBrushTable` (a hash), a
 * `BrushTable_<hash>` string and `MaskBrushUncompressedBytes`, with no `Masks` list, every other field as written, and
 * Jim saw the strokes [handle: %TEMP%\LrC-AVG\masks-verify\mask_verify_2026-10-29T02-47-46-629Z.json step
 * brush_feather_density, answer y]. The strokes themselves cannot be compared then.
 */
const compressedBrush = (k: string, got: Record<string, unknown>): boolean =>
  k === BRUSH.masks && typeof got["MaskBrushTable"] === "string" && typeof got[`BrushTable_${got["MaskBrushTable"]}`] === "string";

/** `written`'s fields all in `got` with equal values (numbers within 1e-6); fields Lightroom adds or recomputes are its own. */
function covers(written: unknown, got: unknown, key?: string): boolean {
  if (key === BRUSH.dabs) return dabsOf(written) !== null && dabsOf(written) === dabsOf(got);
  if (typeof written === "number" && typeof got === "number") return Math.abs(written - got) <= 1e-6;
  if (written && typeof written === "object" && got && typeof got === "object") {
    if (isEmpty(written) || isEmpty(got)) return isEmpty(written) && isEmpty(got);
    if (Array.isArray(written) && (!Array.isArray(got) || written.length !== got.length)) return false;
    return Object.entries(written).every(([k, x]) => recomputed.has(k) || settling.has(k) || (k in got ? covers(x, (got as Record<string, unknown>)[k], k) : omittedZero(k, x) || compressedBrush(k, got as Record<string, unknown>)));
  }
  return written === got;
}

/** What differs between the corrections written and the table read back (matched by CorrectionID); [] when it took. */
export function verifyTable(written: readonly Correction[], readBack: Readonly<Record<string, unknown>>): string[] {
  let back: Correction[];
  try {
    back = readTable(readBack);
  } catch (err) {
    return [(err as Error).message];
  }
  const problems: string[] = [];
  if (back.length !== written.length) problems.push(`${written.length} masks written, ${back.length} read back`);
  for (const w of written) {
    const got = back.find((b) => b[C.id] === w[C.id]);
    if (!got) problems.push(`mask ${String(w[C.name] ?? w[C.id])} is missing from the read-back`);
    else if (!covers(w, got)) problems.push(`mask ${String(w[C.name] ?? w[C.id])} reads back different`);
  }
  return problems;
}

/**
 * The AI kinds (mask-ai-kinds.ts has the numbers and where each comes from): the fields that tell a
 * kind (MaskSubType, MaskSubCategoryID, MaskVersion 1), LrDevelopController's subtype when that route
 * made it, and whether it needs a point on the photo. mask-ops.ts writes a new component in Adobe's
 * own form, as Lightroom's adaptive presets carry it: these fields, ReferencePoint, ErrorReason 0; no
 * digests and none of the photo's own fields (ModelVersion, Origin, FullMaskSize, WholeImageArea).
 */
export type MaskKind = "linear" | "radial" | "luminance" | "color_range" | "depth_range" | "brush" | AiKind;
type AiSpec = { dc: string | null; label: string; point: boolean; fields: Readonly<Record<string, number>> };
export const AI_KINDS = Object.fromEntries(
  Object.entries(AI_KIND_DATA).map(([k, d]) => [
    k,
    { dc: d.dc, label: d.label, point: d.point, fields: { [IMAGE.subType]: d.subType, ...(d.subCategory !== null ? { [IMAGE.subCategory]: d.subCategory } : {}), [IMAGE.maskVersion]: 1 } },
  ]),
) as unknown as Readonly<Record<AiKind, AiSpec>>;
export const isAiKind = (k: string): k is AiKind => k in AI_KINDS;
export const KIND_LABELS: Readonly<Record<MaskKind, string>> = {
  linear: "Linear Gradient",
  radial: "Radial Gradient",
  luminance: "Luminance Range",
  color_range: "Color Range",
  depth_range: "Depth Range",
  brush: "Brush",
  ...(Object.fromEntries(Object.entries(AI_KINDS).map(([k, v]) => [k, v.label])) as Record<AiKind, string>),
};

/** The kind of a component, read from its fields; "other" for anything the captures did not show. */
export function componentKind(m: Component): MaskKind | "ai" | "range" | "other" {
  if (m[M.what] === WHAT.linear) return "linear";
  if (m[M.what] === WHAT.radial) return "radial";
  if (m[M.what] === WHAT.aggregate) return "brush";
  if (m[M.what] === WHAT.range) {
    const type = (m[RANGE.holder] as Record<string, unknown> | undefined)?.[RANGE.type];
    return type === 2 ? "luminance" : type === 1 ? "color_range" : type === -1 ? "depth_range" : "range";
  }
  if (m[M.what] !== WHAT.image) return "other";
  const tells = (k: AiKind): boolean => m[IMAGE.subType] === AI_KINDS[k].fields[IMAGE.subType] && m[IMAGE.subCategory] === AI_KINDS[k].fields[IMAGE.subCategory];
  return (Object.keys(AI_KINDS) as AiKind[]).find(tells) ?? "ai";
}

/** Every key of a Mask/Image component in the committed captures [handle: docs\reports\phase6\masks-capture\3_dump-1.json, capture2-templates.json, capture3-*.json, capture4-row6_people_by_hand.json]. */
export const IMAGE_KEYS: ReadonlySet<string> = new Set([
  "What", "MaskActive", "MaskName", "MaskBlendMode", "MaskInverted", "MaskSyncID", "MaskValue", "MaskVersion", "MaskSubType", "MaskSubCategoryID", "ReferencePoint",
  "ErrorReason", "MaskID", "MaskDigest", "InputDigest", "LocalInputDigest", "InputDigestVersion", "LocalInputDigestVersion", "ModelVersion", "Origin", "FullMaskSize",
  "WholeImageArea", "InstanceIDs", "InstanceBounds",
]);
const pairOf = (subType: unknown, subCategory: unknown): string => `${String(subType)}:${subCategory === undefined || subCategory === null ? "" : String(subCategory)}`;
/** The AI kinds' (MaskSubType, MaskSubCategoryID) pairs, and 3 + 13, which Lightroom made of an entry and which round-tripped [handle: capture4-check.json steps `row6_person_entire`, `row6_person_entire_round_trip`]. */
const TRUSTED_PAIRS: ReadonlySet<string> = new Set([...Object.values(AI_KINDS).map((k) => pairOf(k.fields[IMAGE.subType], k.fields[IMAGE.subCategory])), pairOf(3, 13)]);

/**
 * Why a component's structure is not trusted in a table written back, or null when it is (the lead's
 * decision, 2026-10-04: the variant that covers every kind the engine makes, and no more). Trusted:
 * linear, radial and luminance; a Mask/Image of a known pair (TRUSTED_PAIRS) whose InstanceIDs, if any,
 * name one person, and whose keys are all in IMAGE_KEYS. Round trips behind it: capture 1 wrote back sky
 * (2) and subject (1) unchanged [handle: docs\reports\phase6\masks-capture\check.json `4_write_back`];
 * capture 4's read back unchanged landscape vegetation, mountains and sky, every person's face skin and
 * hair, Entire Person with InstanceIDs and the 3 + 13 entry [handle: capture4-check.json `round_trip`,
 * steps `row*_round_trip`]; the other known pairs share those structures [inference]. A colour range and a
 * brush are trusted too (engine 1.1.0, issue #190): Lightroom read a hand-made one of each back unchanged
 * twice beside a new radial [handle: docs\reports\phase8.5\mask-carry\mask_carry_2026-10-11T22-37-39-161Z.json
 * `diff_lines`] [stated: Jim, 2026-10-24, "Whole-mask edits"]. A depth range (no capture) and any other What or
 * RangeMask type stay refused, and so does Select Objects [unverified: no capture shows its MaskSubType].
 */
export function untrusted(m: Component): string | null {
  const kind = componentKind(m);
  if (kind === "linear" || kind === "radial" || kind === "luminance" || kind === "color_range" || kind === "brush") return null;
  if (m[M.what] !== WHAT.image) return `its kind (${String(m[M.what])}) was not round-tripped in the masks captures`;
  if (!TRUSTED_PAIRS.has(pairOf(m[IMAGE.subType], m[IMAGE.subCategory]))) return `its AI kind (MaskSubType ${String(m[IMAGE.subType])}, category ${String(m[IMAGE.subCategory] ?? "none")}) is not one the masks captures round-tripped`;
  const ids = m[IMAGE.instanceIds];
  if (ids !== undefined && (!Array.isArray(ids) || ids.length !== 1)) return `it names ${Array.isArray(ids) ? ids.length : "no list of"} people (InstanceIDs)`;
  const odd = Object.keys(m).filter((k) => !IMAGE_KEYS.has(k));
  return odd.length > 0 ? `it has fields the masks captures never showed (${odd.join(", ")})` : null;
}

/** A new id in the captured formats: CorrectionID / MaskID as an upper-case UUID, the sync ids as 32 upper-case hex digits. */
export const newMaskId = (): string => randomUUID().toUpperCase();
export const newSyncId = (): string => randomUUID().replace(/-/g, "").toUpperCase();

/** Whether an AI component has computed: Lightroom writes its digest once it has [handle: check.json `7_sky.new_digests`]. */
export const computed = (m: Component): boolean => typeof m[IMAGE.digest] === "string" && m[IMAGE.digest] !== "";
/** A component's ReferencePoint as [x, y] in 0-1, or null. */
export function pointOf(m: Component | null | undefined): [number, number] | null {
  const at = m?.[IMAGE.referencePoint];
  if (typeof at !== "string") return null;
  const [x, y] = at.split(/\s+/).map(Number);
  return Number.isFinite(x) && Number.isFinite(y) ? [x as number, y as number] : null;
}
/** An AI component's ErrorReason when it is a number other than 0, else null: Snow and Water on a photo without them came back with ErrorReason 1, and no dialog [handle: docs\reports\phase6\masks-capture\capture4-check.json steps `row4_snow`, `row4_water`]. */
export function aiError(m: Component): number | null {
  const n = Number(m[IMAGE.errorReason] ?? 0);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

export const components = (e: Correction): Component[] => e[C.masks] as Component[];
/** A correction's Amount (CorrectionAmount), 1 when absent [inference: lr_create_mask writes 1, mask-ops.ts newCorrection]; Lightroom stores amounts below 1 [handle: docs\reports\phase8\probes\kinds.json `"CorrectionAmount": 0.66`]. */
export const amountOf = (e: Correction): number => Number(e[C.amount] ?? 1);
/**
 * The Amount slider as the tools take it, in % of the mask's sliders: 100 is Lightroom's default (stored 1 [handle:
 * docs\reports\phase6\masks-capture\3_dump-1.json]). That the slider goes to 200 is [unverified]; a value Lightroom
 * does not keep is refused by the read-back.
 */
export const AMOUNT_RANGE = { min: 0, max: 200 } as const;
export const amountPct = (e: Correction): number => Math.round(amountOf(e) * 10_000) / 100;
/** The local sliders of `sliders` that need a newer Lightroom than the others. */
export const newerSliders = (sliders: Readonly<Record<string, number>> | undefined): Array<{ name: string; since: string }> =>
  Object.keys(sliders ?? {}).flatMap((name) => { const since = LOCAL_PARAMS.get(name)?.since; return since ? [{ name, since }] : []; });
