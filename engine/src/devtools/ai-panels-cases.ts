// The cases of `npm run ai-panels:probe` (ai-panels-probe.ts), each on its own imported copy. Every prediction is
// [inference] unless its line in docs\reports\phase11\AI-PANELS-356.md gives a source.

import { rmSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { applyOp, cropKeys, readTable, summarize, tableSettings, type SdkSettings } from "../params/index.js";
import { frameFor } from "../session/crop.js";
import { act, caseOf, field, open, row, twice, type Act, type Acted, type Rig } from "./ai-panels-probe.js";
import { lab } from "./batch-probe-lab.js";
import { CROP } from "./develop-write-probe.js";
import { call, type Json } from "./library-check.js";
import { blobOf, grey, pointVerdict, radialOp, sameGeometry } from "./mask-crop-probe.js";
import { imageDiff, isSame } from "./mask-copy-probe.js";

/** The photos by their part: which file each is a copy of. Water with reflections for the first two [handle: the fixture 20260110-_Z8A0173.NEF, looked at 2026-12-27]. */
export const PHOTOS = {
  reflection: "20260110-_Z8A0173.NEF", tool: "20260110-_Z8A0173.NEF", combine: "20260906-_OZ80005.NEF", size: "20260906-_OZ80005.NEF", jpeg: "20260907-_OZ80093.jpg",
} as const;
export type Uuids = Record<keyof typeof PHOTOS, string>;

const TOOL = "lr_set_reflection_removal";
const SAME = { mean: 0, p999: 0, max: 0 };
const alike = async (a: Buffer, b: Buffer): Promise<boolean> => imageDiff(a, b).then((x) => isSame(x, SAME), () => false);
const FULL_TIMEOUT_MS = 300_000;

/** What the stored settings say of Reflection Removal, as Reflection.lua reads them: its filter, and how large the amount there is. Its sign is not in that number (GitHub issue #424): the panel has it. */
function storedReflection(s: SdkSettings): { on: boolean; amount: number | null } {
  const list = (s["FilterList"] as { Filters?: Array<{ Name?: string; Images?: Array<{ BlendParams?: string[] }> }> } | undefined)?.Filters;
  const filter = Array.isArray(list) ? list.find((f) => f.Name === "Reflections") : undefined;
  const [n, of] = (filter?.Images?.[0]?.BlendParams?.[0] ?? "").split("/").map(Number);
  return { on: filter !== undefined, amount: of ? Math.round((100 * Math.abs(n ?? NaN)) / of) : null };
}

/** One reflection call after another with the Remove tool's Reflection Removal open, each finished before the next. */
async function reflection(d: Rig, uuid: string): Promise<void> {
  await open(d, uuid);
  row(d, { case: "reflection", step: "read, panel closed", expected: "not predicted: run 1 could not read it, this says why", ok: null, seen: (await act(d, uuid)).look });
  const start = await act(d, uuid, { call: "remove_panel" }, (l) => l.reflection !== null);
  row(d, { case: "reflection", step: "read, panel open", expected: "supported on this raw, and off", ok: field(start.look, "reflection", "isSupported") === true && field(start.look, "reflection", "checkboxState") !== true, seen: start });
  const plain = await lab(d).render(uuid, "reflection-before");
  const steps: Array<[string, Act, Json]> = [
    ["on, 100, preview", { call: "reflection", amount: 100, quality: "preview" }, { checkboxState: true, amount: 100, quality: "preview" }],
    ["amount 40", { call: "reflection_amount", amount: 40 }, { checkboxState: true, amount: 40, quality: "preview" }],
    ["quality standard", { call: "reflection_quality", quality: "standard" }, { checkboxState: true, amount: 40, quality: "standard" }],
    ["quality best", { call: "reflection_quality", quality: "best" }, { checkboxState: true, amount: 40, quality: "best" }],
    ["off", { call: "reflection", amount: 40, quality: "best" }, { checkboxState: false }],
  ];
  let last = plain;
  for (const [i, [step, what, want]] of steps.entries()) {
    const shown = (l: Acted["look"]): boolean => {
      const s = storedReflection(l.settings);
      return Object.entries(want).every(([k, v]) => l.reflection?.[k] === v) && s.on === want["checkboxState"] && (!s.on || s.amount === Math.abs(Number(want["amount"])));
    };
    const a = await act(d, uuid, what, shown);
    const p = await twice(d, uuid, `reflection-${i + 1}`);
    row(d, { case: "reflection", step, expected: `the panel reads ${JSON.stringify(want)}, and the stored settings hold it`, ok: a.error === null && shown(a.look) && a.settings_changed.length > 0, seen: { ...a, stored: storedReflection(a.look.settings) } });
    row(d, { case: "reflection", step: `${step}, finished`, expected: "Lightroom's signals went quiet and the picture no longer changed", ok: a.finished_ms !== null && p.held, seen: { finished_ms: a.finished_ms, diff: p.diff } });
    const back = await alike(plain, p.picture);
    row(d, { case: "reflection", step: `${step}, picture`, expected: want["checkboxState"] === false ? "as before Reflection Removal" : "another than before Reflection Removal", ok: back === (want["checkboxState"] === false), seen: { as_before: back } });
    const still = await alike(last, p.picture);
    row(d, { case: "reflection", step: `${step}, changed`, expected: "another picture than the step before", ok: !still, seen: { as_step_before: still } });
    last = p.picture;
  }
}

/** The tool as an AI app calls it, on a copy the panel was never used on, on `off`, whose Reflection Removal is off, right after it, and on a JPEG. */
async function tool(d: Rig, uuid: string, off: string, jpeg: string): Promise<void> {
  const ask = async (u: string, args: Json): Promise<Json> => {
    const j = await call(d.tools, TOOL, { uuids: [u], ...args });
    return ((j["photos"] as Json[] | undefined) ?? [])[0] ?? j;
  };
  const steps: Array<[Json, string]> = [
    [{ active: true, amount: 60, quality: "standard" }, "applied"], [{ active: true, amount: 60, quality: "standard" }, "unchanged"],
    [{ active: true, amount: 30 }, "applied"], [{ active: true, amount: 50, quality: "preview" }, "applied"], [{ active: false }, "applied"], [{ active: false }, "unchanged"],
  ];
  for (const [args, status] of steps) {
    if (args["active"] === false && status === "applied") {
      // Develop shows a photo that has it on; the panel may still describe that one when the next is opened (Reflection.lua).
      await open(d, uuid);
      const p = await ask(off, { active: false });
      const before = (p["reflection_removal"] as { before?: Json } | undefined)?.before;
      row(d, { case: "tool", step: "another photo, off, opened after one that is on", expected: "unchanged, read as off", ok: p["status"] === "unchanged" && before !== undefined && before["on"] !== true, must: true, seen: p });
    }
    const p = await ask(uuid, args);
    const after = (p["reflection_removal"] as { after?: Json } | undefined)?.after;
    const { active, ...values } = args;
    const held = (after?.["on"] === true) === active && Object.entries(values).every(([k, v]) => after?.[k] === v);
    row(d, { case: "tool", step: JSON.stringify(args), expected: `${status}, and the panel after it reads that`, ok: p["status"] === status && held, must: true, seen: p });
  }
  row(d, { case: "tool", step: "a JPEG, on", expected: "not predicted: applied, or skipped as not supported", ok: null, seen: await ask(jpeg, { active: true }) });
  await open(d, jpeg);
  row(d, { case: "tool", step: "a JPEG, both panels", expected: "not predicted: which of the Enhance edits are enabled", ok: null, seen: (await act(d, jpeg)).look });
}

/** The three Enhance edits switched one on top of the other, then off again. */
async function combine(d: Rig, uuid: string): Promise<void> {
  await open(d, uuid);
  row(d, { case: "combine", step: "read", expected: "not predicted: what the panel offers on a raw", ok: null, seen: (await act(d, uuid)).look });
  const now = { rawDetailsState: false, denoiseState: false, superResState: false };
  const steps: Array<[string, keyof typeof now, boolean, Act]> = [
    ["Raw Details on", "rawDetailsState", true, { call: "enhance", name: "rawDetails", value: true }],
    ["Denoise 50 on top", "denoiseState", true, { call: "enhance", name: "denoise", value: true, amount: 50 }],
    ["Super Resolution on top", "superResState", true, { call: "enhance", name: "superRes", value: true }],
    ["Super Resolution off", "superResState", false, { call: "enhance", name: "superRes", value: false }],
    ["Denoise off", "denoiseState", false, { call: "enhance", name: "denoise", value: false }],
    ["Raw Details off", "rawDetailsState", false, { call: "enhance", name: "rawDetails", value: false }],
  ];
  for (const [i, [step, name, value, what]] of steps.entries()) {
    now[name] = value;
    const want = { ...now };
    const a = await act(d, uuid, what);
    const p = await twice(d, uuid, `combine-${i + 1}`);
    const shown = Object.entries(want).every(([k, v]) => (field(a.look, "enhance", k) === true) === v);
    row(d, { case: "combine", step, expected: `the panel reads ${JSON.stringify(want)}: the others stay as they were`, ok: a.error === null && shown && a.settings_changed.length > 0, seen: a });
    row(d, { case: "combine", step: `${step}, finished`, expected: "Lightroom's signals went quiet and the picture no longer changed", ok: a.finished_ms !== null && p.held, seen: { finished_ms: a.finished_ms, diff: p.diff } });
  }
}

type Size = { width: number; height: number };
type Measured = { catalog: unknown; cropped: unknown; crop: SdkSettings; mask: unknown; preview: Size; full: Size; picture: Buffer };
const size = async (file: Buffer | string): Promise<Size> => {
  const { width, height } = await sharp(file).metadata();
  return { width, height };
};

/** The photo's size by every route the engine uses: the catalog's metadata, the crop, the stored masks, the preview and a full-size export. */
async function sizes(d: Rig, uuid: string, name: string): Promise<Measured> {
  const c = (await d.client.request("get_context", { photo_uuid: uuid })) as Json;
  const s = await lab(d).settings(uuid);
  const { picture } = await twice(d, uuid, name);
  const out = await d.client.request("export_photo", { photo_uuid: uuid, format: "jpeg", quality: 60 }, { timeoutMs: FULL_TIMEOUT_MS });
  try {
    const full = await size(out.files[0]!);
    return { catalog: { width: c["width"], height: c["height"] }, cropped: c["cropped_dimensions"], crop: cropKeys(s), mask: readTable(s), preview: await size(picture), full, picture };
  } finally {
    if (path.basename(path.dirname(out.dir)) === "exports") rmSync(out.dir, { recursive: true, force: true }); // the plugin's own temp folder (Transfer.lua)
  }
}

/** A radial at `p` of the preview, written as lr_create_mask writes one, in place of the photo's masks. */
async function radial(d: Rig, uuid: string, p: { x: number; y: number }, n: number): Promise<{ readback: boolean }> {
  const l = lab(d);
  const s = await l.settings(uuid);
  const frame = await frameFor(s, () => d.client.request("get_context", { photo_uuid: uuid }));
  const op = radialOp(p, n);
  const plan = applyOp([], op, frame);
  await l.apply(uuid, tableSettings(plan.entries, false));
  return { readback: sameGeometry(op.geometry, (await l.table(uuid)).map((e) => summarize(e, frame)).find((m) => m.id === plan.id)?.geometry) };
}

const [FIRST, SECOND] = [{ x: 0.35, y: 0.4 }, { x: 0.6, y: 0.65 }];
/** Another crop than CROP, inside it. */
const CROP2 = { CropLeft: 0.2, CropTop: 0.15, CropRight: 0.8, CropBottom: 0.8 };
const near = (a: number, b: number): boolean => Math.abs(a / b - 1) <= 0.005;

/** Super Resolution on a cropped photo with a radial mask: do the numbers the engine crops and masks with still hold? */
async function superRes(d: Rig, uuid: string): Promise<void> {
  const l = lab(d);
  const add = (step: string, expected: string, ok: boolean, seen: unknown): void => row(d, { case: "size", step, expected, ok, seen });
  await l.apply(uuid, CROP);
  await open(d, uuid);
  const bare = await grey((await twice(d, uuid, "size-crop-only")).picture);
  const spot = async (p: { x: number; y: number }, m: Measured, readback: boolean) => pointVerdict(p, blobOf(bare, await grey(m.picture)), readback);
  const placed = await radial(d, uuid, FIRST, 1);
  const { picture: _p, ...was } = await sizes(d, uuid, "size-before").then(async (m) => {
    const v = await spot(FIRST, m, placed.readback);
    add("before, mask", "the radial is where it was put", v.ok, v);
    return m;
  });

  const on = await act(d, uuid, { call: "enhance", name: "superRes", value: true });
  add("Super Resolution on", "the panel reads superResState true and the stored settings changed", on.error === null && field(on.look, "enhance", "superResState") === true && on.settings_changed.length > 0, on);
  const m = await sizes(d, uuid, "size-superres");
  const { picture: _q, ...is } = m;
  const both = { before: was, after: is };
  add("full-size export", "twice as wide and twice as high", near(is.full.width, was.full.width * 2) && near(is.full.height, was.full.height * 2), both);
  const [w0, w1] = [was.catalog as Size, is.catalog as Size];
  add("width and height in the catalog", "twice as large, as the export", near(w1.width, w0.width * 2) && near(w1.height, w0.height * 2), { before: w0, after: w1, cropped: [was.cropped, is.cropped] });
  add("crop keys", "unchanged", JSON.stringify(is.crop) === JSON.stringify(was.crop), [was.crop, is.crop]);
  add("mask as stored", "unchanged", JSON.stringify(is.mask) === JSON.stringify(was.mask), [was.mask, is.mask]);
  add("preview size", "unchanged", JSON.stringify(is.preview) === JSON.stringify(was.preview), [was.preview, is.preview]);
  const still = await spot(FIRST, m, true);
  add("mask in the picture", "where it was", still.ok, still);

  const again = await radial(d, uuid, SECOND, 2);
  const v = await spot(SECOND, { ...m, picture: (await twice(d, uuid, "size-superres-new-mask")).picture }, again.readback);
  add("a new mask", "lands where it is put", v.ok, v);
  await l.apply(uuid, CROP2);
  const kept = cropKeys(await l.settings(uuid));
  const seen = await size((await twice(d, uuid, "size-superres-new-crop")).picture);
  const aspect = (w0.width * (CROP2.CropRight - CROP2.CropLeft)) / (w0.height * (CROP2.CropBottom - CROP2.CropTop));
  add("a new crop", "stored as written, and the preview has its shape", Object.entries(CROP2).every(([k, x]) => Math.abs(Number(kept[k]) - x) < 1e-4) && near(seen.width / seen.height, aspect), { kept, preview: seen, aspect });

  await l.apply(uuid, CROP);
  await radial(d, uuid, FIRST, 1);
  const off = await act(d, uuid, { call: "enhance", name: "superRes", value: false });
  const end = await sizes(d, uuid, "size-off");
  add("Super Resolution off", "sizes and crop as before it", off.error === null && field(off.look, "enhance", "superResState") !== true && JSON.stringify([end.catalog, end.cropped, end.crop, end.full]) === JSON.stringify([was.catalog, was.cropped, was.crop, was.full]), { act: off, sizes: { catalog: end.catalog, cropped: end.cropped, crop: end.crop, full: end.full } });
}

/** Every case in turn, or only those of Reflection Removal; what stopped early, by name. */
export async function runCases(d: Rig, uuids: Uuids, reflectionOnly = false): Promise<string[]> {
  const first = [
    await caseOf(d, "reflection", "Reflection Removal on, amount, quality, off (panel)", () => reflection(d, uuids.reflection)),
    await caseOf(d, "tool", TOOL, () => tool(d, uuids.tool, uuids.reflection, uuids.jpeg)),
  ];
  const rest = reflectionOnly ? [] : [
    await caseOf(d, "combine", "Raw Details, Denoise and Super Resolution together", () => combine(d, uuids.combine)),
    await caseOf(d, "size", "Super Resolution on a cropped photo with a mask", () => superRes(d, uuids.size)),
  ];
  return [...first, ...rest].filter((s) => s !== null);
}
