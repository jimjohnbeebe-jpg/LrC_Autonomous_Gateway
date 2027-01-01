// `npm run edit:check -- user-moves` (issues #379, #378): a slider moved behind the session's back is reported and held, the
// session's own writes are not, and one step of Lightroom's history goes back and forward. The move is written through the
// bridge past the session, which knows nothing of it, as it knows nothing of a hand on a slider. Report:
// docs\reports\phase11\USER-MOVES-379.md.

import { answered, differing, openedSettings, settingsOf, wasIs, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF"] as const;

export async function run(c: EditCheck): Promise<void> {
  const [raw] = c.uuids as [string];
  const start = await openedSettings(c, raw);
  const behind = (settings: Json, name: string) => c.client.request("apply_settings", { target_uuid: raw, settings, history_name: `AVG check ${name}` }, { timeoutMs: 60_000 });
  const session_id = answered(await call(c.tools, "lr_begin_session", { return_image: "none", max_passes: 8 }))["session_id"] as string;
  const pass = async (args: Json): Promise<Json> => answered(await call(c.tools, "lr_step", { session_id, rationale: "edit check", return_image: "none", ...args }));
  const movesOf = (j: Json): Json[] => (j["user_moves"] as Json[] | undefined) ?? [];
  try {
    await step(c, "four passes of the engine's own report no move", async () => {
      const js = [await pass({ settings: { exposure: 0.4, contrast: 10, shadows: 20 } }), await pass({ settings: { temperature: 400, tint: 5 } }), await pass({ settings: { "tone_curve.master": [0, 0, 128, 136, 255, 255], "grading.shadows.hue": 210, "grading.shadows.sat": 10 } }), await pass({ settings: { "sharpening.amount": 10, "vignette.amount": -10 } })];
      return { checks: { "nothing reported": js.every((j) => movesOf(j).length === 0) }, detail: js.map((j) => ({ pass: j["pass"], moves: movesOf(j) })) };
    });
    await step(c, "a move is reported once with both values, and the slider is held", async () => {
      const was = await settingsOf(c, raw);
      await behind({ Exposure2012: 0.75 }, "a hand on Exposure");
      const j = await pass({ settings: { exposure: -0.3, contrast: 5 } });
      const now = await settingsOf(c, raw);
      const refused = (j["refused"] as Json[]).find((r) => r["name"] === "exposure");
      const [move, ...others] = movesOf(j);
      const next = await pass({ settings: { shadows: 5 } });
      return {
        checks: { "Exposure alone reported": move?.["label"] === "Exposure" && others.length === 0, "both values": move?.["before"] === was["Exposure2012"] && move?.["after"] === 0.75, "left as moved": now["Exposure2012"] === 0.75 && refused?.["by"] === "user", "not reported again": movesOf(next).length === 0 },
        detail: { moves: movesOf(j), refused, exposure: now["Exposure2012"] },
      };
    });
    await step(c, "release lets the engine change it again", async () => {
      await pass({ settings: { exposure: -0.1 }, release: ["exposure"] });
      const exposure = Number((await settingsOf(c, raw))["Exposure2012"]);
      return { checks: { "0.1 lower": Math.abs(exposure - 0.65) < 0.006 }, detail: { exposure } };
    });
  } finally {
    await step(c, "the session's revert puts the photo back", async () => {
      const ended = await call(c.tools, "lr_end_session", { session_id, outcome: "revert" });
      const now = await settingsOf(c, raw);
      const differ = differing(start, now);
      return { checks: { "settings as at the start": differ.length === 0 }, detail: { ended: ended["outcome"] ?? ended["code"], differ: wasIs(differ, start, now) } };
    });
  }
  // The stamp an accept leaves on the photo must not be what the undo takes back (docs\reports\phase11\QA-1.11.0.md "Antigravity").
  await step(c, "an undo right after an accepted edit takes back its last pass", async () => {
    const contrast = async () => (await settingsOf(c, raw))["Contrast2012"];
    const was = await contrast();
    const { session_id: kept } = answered(await call(c.tools, "lr_begin_session", { return_image: "none", max_passes: 2, guardrails: { clip_high_pct: 100, clip_low_pct: 100 } }));
    answered(await call(c.tools, "lr_step", { session_id: kept, rationale: "edit check", return_image: "none", settings: { contrast: 12 } }));
    const edited = await contrast();
    const ended = answered(await call(c.tools, "lr_end_session", { session_id: kept, outcome: "accept" }));
    const undo = answered(await call(c.tools, "lr_undo_last_step", { confirm: true }));
    const now = await contrast();
    return { checks: { "the pass was written": edited !== was, "the stamp was written": ended["avg_stamp"] === "written", "the undo took the pass back": now === was }, detail: { contrast: [was, edited, now], stamp: ended["avg_stamp"], undo } };
  });
  await step(c, "one step undone, then redone", async () => {
    const at = async () => (await settingsOf(c, raw))["Contrast2012"];
    const first = await at();
    await behind({ Contrast2012: 37 }, "a step to undo");
    const undo = answered(await call(c.tools, "lr_undo_last_step", { confirm: true }));
    const undone = await at();
    const redo = answered(await call(c.tools, "lr_redo_last_step", { confirm: true }));
    const redone = await at();
    return { checks: { "undone in Lightroom": undone === first, "redone in Lightroom": redone === 37, "the redo says so": redo["redone"] === true }, detail: { undo, redo, contrast: [first, 37, undone, redone] } };
  });
}
