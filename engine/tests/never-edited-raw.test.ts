// A raw photo imported and never edited: Lightroom reports no Temperature or Tint, and every edit tool refused it with
// PIPELINE_UNKNOWN (issue #309; docs\reports\phase11\DEVELOP-309.md "Run 1").

import { beforeEach, expect, it } from "vitest";
import { ID, SHORT, clean, fails, lr, manager, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();
beforeEach(() => {
  clean();
  delete lr.settings["Temperature"];
  delete lr.settings["Tint"];
  lr.settings["WhiteBalance"] = "As Shot";
});

it("is edited in a session and put back; a relative temperature is refused with the way to set one", async () => {
  const begun = await manager.begin({ max_passes: 4, intent_id: "test_plain" });
  expect(begun.json["target"]).toMatchObject({ pipeline: "raw", white_balance_unit: "kelvin" });
  const out = await manager.step({ session_id: ID, settings: { shadows: 20, temperature: 300 }, rationale: "open the shadows" });
  expect(out.json).toMatchObject({ applied: [{ name: "shadows", after: 20 }], refused: [{ name: "temperature", reason: expect.stringMatching(/never edited.*lr_set_develop_settings/) }] });
  expect(lr.history).toContain(`AVG ${SHORT} pass 1/4`);
  expect((await fails(manager.step({ session_id: ID, settings: { temperature: 300 }, rationale: "warmer" }))).code).not.toBe("PIPELINE_UNKNOWN");
  const end = await manager.end({ session_id: ID, outcome: "revert" });
  expect(end.json).toMatchObject({ ok: true, revert: { differing: [] } });
  expect(lr.settings).not.toHaveProperty("Temperature");
});
