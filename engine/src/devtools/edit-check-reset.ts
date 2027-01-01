// `npm run edit:check -- reset`: lr_reset on a photo and on a virtual copy made just before, each with and without masks and
// a crop, called with the Library open, as in Jim's free test of 2026-12-31, where it did nothing twice on a new copy
// with 10 masks and a crop [stated: Jim]; once more with the photo already open in Develop. A Reset that did nothing
// must leave no snapshot. Report: docs\reports\phase11\RESET-BRUSH.md.

import { answered, openedSettings, settingsOf, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260906-_OZ80005.NEF"] as const;

const MASKS: ReadonlyArray<[kind: string, geometry?: Json]> = [
  ["linear", { zero: { x: 0.5, y: 0.3 }, full: { x: 0.5, y: 0.7 } }],
  ["radial", { left: 0.2, top: 0.25, right: 0.6, bottom: 0.75, feather: 50 }],
  ["sky"],
];
const CASES = [{ masks: false, crop: false }, { masks: false, crop: true }, { masks: true, crop: false }, { masks: true, crop: true }] as const;
const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? {};

export async function run(c: EditCheck): Promise<void> {
  const [raw] = c.uuids as [string];
  await openedSettings(c, raw);
  const snapshots = async (uuid: string): Promise<number> => (answered(await call(c.tools, "lr_list_snapshots", { uuid }))["snapshots"] as Json[]).length;
  const start = (answered(await call(c.tools, "lr_create_snapshot", { uuid: raw, name: "AVG check start" }))["snapshot"] as Json)["id"];

  const prepare = async (masks: boolean, crop: boolean): Promise<void> => {
    answered(await call(c.tools, "lr_apply_snapshot", { uuid: raw, snapshot_id: start, confirm: true }));
    answered(await call(c.tools, "lr_set_develop_settings", { uuids: [raw], settings: { Contrast2012: 25 } }));
    if (crop) answered(await call(c.tools, "lr_crop", { uuids: [raw], box: { x: 0.1, y: 0.02, w: 0.85, h: 0.85 }, return_image: "none" }));
    if (!masks) return;
    await c.client.request("select_photo", { uuid: raw, in_develop: true }, { timeoutMs: 60_000 });
    const session_id = answered(await call(c.tools, "lr_begin_session", { return_image: "none", max_passes: 8 }))["session_id"];
    try {
      for (const [kind, geometry] of MASKS) answered(await call(c.tools, "lr_create_mask", { session_id, kind, ...(geometry ? { geometry } : {}), sliders: { "local.exposure": 0.2 }, rationale: "edit check", return_image: "none" }));
    } finally {
      answered(await call(c.tools, "lr_end_session", { session_id, outcome: "accept" }));
    }
  };
  const copyOf = async (): Promise<string> => String(first(answered(await call(c.tools, "lr_create_virtual_copies", { uuids: [raw] })))["copy_uuid"]);
  /** The view first, then the Reset: what it answered, and whether the photo is really clean. */
  const reset = async (uuid: string, develop: boolean) => {
    if (develop) await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    else answered(await call(c.tools, "lr_show_photos", { uuids: [uuid], view: "grid" }));
    const had = await snapshots(uuid);
    const { changed: _changed, ...answer } = first(answered(await call(c.tools, "lr_reset", { uuids: [uuid], confirm: true })));
    const now = await settingsOf(c, uuid);
    const left = (await snapshots(uuid)) - had;
    const masks = (now["MaskGroupBasedCorrections"] as unknown[] | undefined)?.length ?? 0;
    const clean = answer["status"] === "reset" && masks === 0 && Number(now["CropLeft"] ?? 0) === 0 && now["Contrast2012"] === 0;
    return { clean, tidy: left === (answer["status"] === "reset" ? 1 : 0), detail: { answer, masks_left: masks, crop_left: now["CropLeft"] ?? null, contrast: now["Contrast2012"] ?? null, snapshots_added: left } };
  };

  for (const { masks, crop } of CASES) {
    const what = `${masks ? "masks" : "no masks"}, ${crop ? "a crop" : "no crop"}`;
    let copy = "";
    await step(c, `a new copy with ${what}, from the Library`, async () => {
      await prepare(masks, crop);
      copy = await copyOf();
      const r = await reset(copy, false);
      return { checks: { "it was reset": r.clean, "a snapshot only of a change": r.tidy }, detail: r.detail };
    });
    await step(c, `the photo itself with ${what}, from the Library`, async () => {
      const r = await reset(raw, false);
      return { checks: { "it was reset": r.clean, "a snapshot only of a change": r.tidy }, detail: r.detail };
    });
  }
  await step(c, "a new copy with masks and a crop, open in Develop", async () => {
    await prepare(true, true);
    const r = await reset(await copyOf(), true);
    return { checks: { "it was reset": r.clean, "a snapshot only of a change": r.tidy }, detail: r.detail };
  });
}
