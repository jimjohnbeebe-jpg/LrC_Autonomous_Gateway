// Question 9 of the parity test plan (issue #379): Jim drags a slider while an edit runs.

import type { ParityCheck } from "../check.js";

const PASSES = 4;

export const check: ParityCheck = {
  title: "you drag one slider during an edit",
  issues: [379],
  asks: true,
  run: async (kit) => {
    const [photo] = await kit.photos(["20260907-_OZ80093.NEF"]);
    await kit.client.request("select_photo", { uuid: photo!.uuid, in_develop: true }, { timeoutMs: 60_000 });
    const begun = await kit.tools.beginSession({ return_image: "none", max_passes: 8, guardrails: { clip_high_pct: 100, clip_low_pct: 100 } });
    const session_id = String(begun.json["session_id"]);
    const moves: unknown[] = [];
    try {
      await kit.ask(`After you answer this, the edit makes ${PASSES} passes on other sliders. Meanwhile, drag Clarity to about +40 in Lightroom and leave it there. Ready?`);
      for (let n = 0; n < PASSES; n++) {
        const { json } = await kit.tools.step({ session_id, settings: { contrast: 6, shadows: 6 }, rationale: "test session", return_image: "none" });
        moves.push(...((json["user_moves"] as unknown[] | undefined) ?? []));
      }
      const asked = await kit.call("lr_step", { session_id, settings: { clarity: -20, vibrance: 5 }, rationale: "test session: asks for the slider the user moved", return_image: "none" });
      moves.push(...((asked["user_moves"] as unknown[] | undefined) ?? []));
      kit.finding("user_moves", moves);
      await kit.step("the move was noticed, and a pass that asks for Clarity leaves it", async () => ({
        checks: { "Clarity reported": moves.some((m) => (m as { name: string }).name === "clarity"), "left alone": ((asked["refused"] as Array<{ name: string; by: string }> | undefined) ?? []).some((r) => r.name === "clarity" && r.by === "user") },
        detail: { moves, refused: asked["refused"] },
      }));
      await kit.ask("Did the slider move smoothly while you dragged it?");
      await kit.ask("Is Clarity still where you put it?");
    } finally {
      await kit.tools.endSession({ session_id, outcome: "revert" });
    }
  },
};
