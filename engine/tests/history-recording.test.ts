// Issue #362: a catalog with Develop History recording off is said at begin, and the edit still runs.

import { describe, expect, it } from "vitest";
import { historyNotices } from "../src/bridge/index.js";
import { HUD_LIMITS } from "../src/bridge/hud-protocol.js";
import { ID, clean, lr, manager, readLog, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

describe("Develop History recording", () => {
  it("is named when off, in the result and the log, and the edit runs and reverts", async () => {
    clean();
    lr.recordHistory = false;
    const before = structuredClone(lr.settings);
    const begun = await manager.begin({ intent_id: "test_plain" });
    expect(begun.json["history_note"]).toMatch(/recording is off/);
    expect(readLog().lightroom?.notices?.[0]).toMatch(/recording is off/);
    await manager.step({ session_id: ID, settings: { contrast: 10 }, rationale: "test" });
    expect(lr.settings["Contrast2012"]).toBe(10);
    await manager.end({ session_id: ID, outcome: "revert" });
    expect(lr.settings).toEqual(before);
  });

  it.each([true, undefined])("is not mentioned when Lightroom says %s", async (on) => {
    clean();
    lr.recordHistory = on;
    expect((await manager.begin({ intent_id: "test_plain" })).json["history_note"]).toBeUndefined();
  });

  it("fits one HUD note", () => {
    expect(historyNotices(false)[0]?.length).toBeLessThanOrEqual(HUD_LIMITS.text);
  });
});
