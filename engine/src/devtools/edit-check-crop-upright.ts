// `npm run edit:check -- crop-upright` (issues #363, #364): one shape on a raw and on a JPEG turned a quarter, around a subject
// each; crop choices, kept as copies; Upright guides on both in one call and suggested ones; each photo put back.
// Report: docs\reports\phase11\CROP-UPRIGHT-363.md.

import sharp from "sharp";
import type { CropView, UprightBox } from "../params/index.js";
import { placeCrop } from "../params/index.js";
import { cropRegion } from "../preview/index.js";
import type { ToolContext, ToolOutput } from "../mcp/tools-shared.js";
import { answered, differing, openedSettings, settingsOf, wasIs, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80093.jpg"] as const;
type Row = Json & { uuid: string; status: string; crop?: { before: CropView; after: CropView }; snapshot?: { id: string } };
type Choice = { aspect: string; crop: CropView; copy?: { status: string; uuid?: string; reason?: string } };

/** No photo has this uuid: its row must fail and the photos after it must still be done. */
const NONE = "AVG-no-such-photo";
const SUBJECT: UprightBox = { x: 0.72, y: 0.1, w: 0.2, h: 0.3 };
const SHAPE = "4:5";
/** Mean difference of two pictures of one place, in 0-255: a crop a few percent off gives more on a detailed photo [inference]. */
const SAME_PLACE = 8;
const SMALL = 48;

const picture = (c: EditCheck, uuid: string): Promise<ToolOutput> =>
  c.tools.call(async (ctx: ToolContext) => {
    const p = await ctx.deps.previews.render({ longEdge: 1600, quality: 90, photoUuid: uuid });
    return { json: { aspect: p.width / p.height }, image: p.jpeg };
  }, {});

const small = (jpeg: Buffer): Promise<Buffer> => sharp(jpeg).removeAlpha().toColourspace("srgb").resize(SMALL, SMALL, { fit: "fill" }).raw().toBuffer();
async function difference(a: Buffer, b: Buffer): Promise<number> {
  const [x, y] = [await small(a), await small(b)];
  return Math.round((x.reduce((sum, v, i) => sum + Math.abs(v - (y[i] as number)), 0) / x.length) * 100) / 100;
}

export async function run(c: EditCheck): Promise<void> {
  const [raw, jpeg] = c.uuids as [string, string];
  const photos = [["raw", raw], ["turned JPEG", jpeg]] as const;
  answered(await call(c.tools, "lr_rotate_photos", { uuids: [jpeg], direction: "right" }));
  const start = new Map<string, Json>();
  for (const [, uuid] of photos) start.set(uuid, await openedSettings(c, uuid));
  const before = new Map<string, ToolOutput>();
  for (const [, uuid] of photos) before.set(uuid, await picture(c, uuid));
  const first = new Map<string, Row>();
  try {
    await step(c, "one shape on two photos, around each subject, with a photo that does not exist between them", async () => {
      const j = answered(await call(c.tools, "lr_crop", { items: [raw, NONE, jpeg].map((uuid) => ({ uuid, subject: SUBJECT })), aspect: SHAPE }));
      for (const r of j["photos"] as Row[]) first.set(r.uuid, r);
      const failed = (j["failed"] as Row[]).map((f) => f.uuid);
      return { checks: { "both cropped": photos.every(([, u]) => first.get(u)?.status === "cropped"), "only the missing one failed": JSON.stringify(failed) === JSON.stringify([NONE]) }, detail: j };
    });
    for (const [kind, uuid] of photos) {
      await step(c, `${kind}: the crop shows the part that was asked for`, async () => {
        const was = before.get(uuid) as ToolOutput;
        const { box } = placeCrop(4 / 5, was.json["aspect"] as number, SUBJECT);
        const now = await picture(c, uuid);
        const cut = await cropRegion(was.image as Buffer, box, { longEdge: 1600, quality: 90 });
        const off = await difference(cut.jpeg, now.image as Buffer);
        return { checks: { "the picture is 4:5": Math.abs((now.json["aspect"] as number) - 0.8) < 0.01, "and shows the same place": off < SAME_PLACE }, detail: { aspect: now.json["aspect"], difference: off, box, crop: first.get(uuid)?.crop } };
      });
    }
    await step(c, "crop choices write nothing, and keep makes a copy of each", async () => {
      const was = await settingsOf(c, raw);
      const ask = async (more: Json): Promise<Choice[]> => answered(await call(c.tools, "lr_crop", { items: [{ uuid: raw, subject: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } }], choices: ["1:1", "16:9"], ...more }))["choices"] as Choice[];
      const seen = await ask({});
      const still = differing(was, await settingsOf(c, raw));
      const kept = await ask({ keep: true });
      const aspects: number[] = [];
      for (const k of kept) if (k.copy?.uuid) aspects.push((await picture(c, k.copy.uuid)).json["aspect"] as number);
      const differ = [...still, ...differing(was, await settingsOf(c, raw))];
      return {
        checks: { "two shapes": seen.length === 2, "the photo did not change": differ.length === 0, "two copies": kept.every((k) => k.copy?.status === "kept"), "each in its shape": Math.abs((aspects[0] ?? 0) - 1) < 0.01 && Math.abs((aspects[1] ?? 0) - 16 / 9) < 0.02 },
        detail: { seen, kept, aspects, differ },
      };
    });
    await step(c, "Upright guides on both photos in one call, with one that does not exist first", async () => {
      const guides = [{ x1: 0.2, y1: 0.1, x2: 0.22, y2: 0.9 }, { x1: 0.8, y1: 0.1, x2: 0.77, y2: 0.9 }];
      const j = answered(await call(c.tools, "lr_set_upright_guides", { items: [NONE, raw, jpeg].map((uuid) => ({ uuid, guides })) }));
      const rows = j["photos"] as Row[];
      return { checks: { "both set": rows.length === 2 && rows.every((r) => r.status === "set"), "one failed": (j["failed"] as Row[]).length === 1 }, detail: { photos: rows.map((r) => ({ uuid: r.uuid, status: r.status, reason: r["reason"], warnings: r["warnings"] })), failed: j["failed"] } };
    });
    await step(c, "suggested guides write nothing, and say why on a photo Transform warps", async () => {
      const was = await settingsOf(c, raw);
      const j = answered(await call(c.tools, "lr_set_upright_guides", { uuids: [raw, jpeg], suggest: true }));
      const rows = j["photos"] as Row[];
      const differ = differing(was, await settingsOf(c, raw));
      return { checks: { "a row for each": rows.length === 2, "none usable while Upright is on": (j["items"] as Json[]).length === 0, "the photo did not change": differ.length === 0 }, detail: { photos: rows, differ } };
    });
  } finally {
    for (const [kind, uuid] of photos) {
      await step(c, `${kind}: the first snapshot puts the photo back`, async () => {
        const id = first.get(uuid)?.snapshot?.id;
        if (!id) return { checks: { "a snapshot was taken": false }, detail: first.get(uuid) ?? null };
        answered(await call(c.tools, "lr_apply_snapshot", { uuid, snapshot_id: id, confirm: true }));
        const [was, now] = [start.get(uuid) as Json, await settingsOf(c, uuid)];
        const differ = differing(was, now);
        return { checks: { "settings as before": differ.length === 0 }, detail: { differ: wasIs(differ, was, now) } };
      });
    }
  }
}
