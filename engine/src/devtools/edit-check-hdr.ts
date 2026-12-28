// `npm run edit:check -- hdr` (issue #360): HDR on, the limit and SDR sliders, the SDR version tuned to the edit without HDR, HDR
// off, and each photo put back. Report: docs\reports\phase11\HDR-360.md.

import type { HdrState } from "../params/index.js";
import { answered, differing, openedSettings, settingsOf, wasIs, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF", "20260907-_OZ80093.jpg"] as const;

type Row = Json & { status?: string; snapshot?: { id: string }; hdr?: { before: HdrState | null; after: HdrState | null }; also_moved?: string[]; match?: { difference: { before: number; after: number }; renders: number } };
const CURVES = ["ExtendedToneCurvePV2012", "ExtendedToneCurvePV2012Blue", "ExtendedToneCurvePV2012Green", "ExtendedToneCurvePV2012Red"];
/** The edit whose look the SDR version must keep. */
const EDIT = { Exposure2012: 0.3, Contrast2012: 15, Highlights2012: -30, Shadows2012: 25 };

export async function run(c: EditCheck): Promise<void> {
  const photos = [["raw", c.uuids[0] as string], ["JPEG", c.uuids[1] as string]] as const;
  for (const [kind, uuid] of photos) {
    const set = async (args: Json): Promise<Row> => {
      const j = answered(await call(c.tools, "lr_set_hdr", { uuids: [uuid], max_renders: 12, ...args }));
      const row = (j["photos"] as Row[])[0];
      if (!row) throw new Error(JSON.stringify(j["failed"]));
      return row;
    };
    await openedSettings(c, uuid);
    await c.client.request("apply_settings", { photo_uuid: uuid, settings: EDIT, history_name: "AVG check edit" }, { timeoutMs: 60_000 });
    const start = await settingsOf(c, uuid);
    let first: Row | undefined;
    try {
      await step(c, `${kind}: HDR on, tuned to the edit without HDR`, async () => {
        first = await set({ active: true, match_sdr: true });
        const d = first.match?.difference;
        return {
          checks: { applied: first.status === "applied", "HDR is on": first.hdr?.after?.active === true, "only the four extended curves moved besides": JSON.stringify(first.also_moved) === JSON.stringify(CURVES), "the SDR version came closer": d !== undefined && (d.after < d.before || d.before <= 1) },
          detail: { status: first.status, reason: first["reason"], also_moved: first.also_moved, match: first.match, ms: first["ms"] },
        };
      });
      await step(c, `${kind}: the limit and two SDR sliders`, async () => {
        const r = await set({ limit: 3, sdr: { clarity: 12, blend: 20 } });
        const now = await settingsOf(c, uuid);
        return { checks: { applied: r.status === "applied", stored: now["HDRMaxValue"] === 3 && now["SDRClarity"] === 12 && now["SDRBlend"] === 20, "nothing else moved": r.also_moved?.length === 0 }, detail: { status: r.status, reason: r["reason"], hdr: r.hdr, also_moved: r.also_moved } };
      });
      await step(c, `${kind}: HDR off, and the SDR sliders stay stored`, async () => {
        const r = await set({ active: false });
        const now = await settingsOf(c, uuid);
        return { checks: { applied: r.status === "applied", "HDR is off": now["HDREditMode"] === 0, "the extended curves are gone": CURVES.every((k) => now[k] === undefined), "it says which sliders stay": String(r["note"]).includes("clarity") }, detail: { status: r.status, note: r["note"], also_moved: r.also_moved } };
      });
    } finally {
      await step(c, `${kind}: the first snapshot puts the photo back`, async () => {
        const id = first?.snapshot?.id;
        if (!id) return { checks: { "a snapshot was taken": false }, detail: first ?? null };
        const j = answered(await call(c.tools, "lr_apply_snapshot", { uuid, snapshot_id: id, confirm: true }));
        const now = await settingsOf(c, uuid);
        const differ = differing(start, now);
        return { checks: { "settings as before": differ.length === 0 }, detail: { changed: Object.keys(j["changed"] as Json), differ: wasIs(differ, start, now) } };
      });
    }
  }
}
