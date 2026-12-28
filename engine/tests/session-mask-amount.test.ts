// A mask's Amount and Glow, and lr_balance_mask (issue #426), against the Lightroom simulator, whose masks are the
// table its apply_settings writes. It renders global settings only, so a test that needs a mask to change the render
// brightens it by the first mask's Amount.

import { describe, expect, it, vi } from "vitest";
import { MASK_TABLE_KEY, type Correction } from "../src/params/index.js";
import type { FakeHandler } from "./helpers/fake-plugin.js";
import { ID, SHORT, clean, client, fails, lr, manager, plugin, readLog, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

const masks = (): Correction[] => (lr.settings[MASK_TABLE_KEY] ?? []) as Correction[];
const pass = { session_id: ID, rationale: "test", return_image: "none" as const };
const RADIAL = { kind: "radial", geometry: { left: 0.1, top: 0.2, right: 0.4, bottom: 0.7 }, sliders: { "local.exposure": 1 } };
const idOf = (out: { json: Record<string, unknown> }): string => (out.json["mask"] as { id: string }).id;
const begin = async (guardrails = {}): Promise<void> => {
  clean();
  await manager.begin({ max_passes: 4, intent_id: "test_plain", return_image: "none", guardrails });
};
/** Run `handler` in place of a command, the real one at hand. */
const wrap = (command: string, handler: (real: FakeHandler) => FakeHandler): void => {
  plugin.handlers.set(command, handler(plugin.handlers.get(command) as FakeHandler));
};
const lightroom = (lrc_version: string): void => {
  const hello = client.hello();
  vi.spyOn(client, "hello").mockReturnValue({ ...hello, lrc_version } as ReturnType<typeof client.hello>);
};
/** The render is `ev` x the first mask's Amount brighter. */
const amountBrightens = (ev: number): void =>
  wrap("export_preview", (real) => async (p, id) => {
    const saved = lr.settings["Exposure2012"];
    lr.settings["Exposure2012"] = Number(saved) + ev * Number(masks()[0]?.["CorrectionAmount"] ?? 0);
    try {
      return await real(p, id);
    } finally {
      lr.settings["Exposure2012"] = saved;
    }
  });

describe("a mask's Amount", () => {
  it("is written on a new mask and on an old one, shown and logged, and leaves the sliders and the other mask alone", async () => {
    await begin();
    const other = idOf(await manager.createMask({ ...pass, ...RADIAL, name: "other" }));
    const made = await manager.createMask({ ...pass, ...RADIAL, name: "faded", amount: 40 });
    expect(made.json["mask"]).toMatchObject({ amount: 40, sliders: { "local.exposure": 1 } });
    const otherBefore = structuredClone(masks().find((m) => m.CorrectionID === other));
    const out = await manager.editMask({ ...pass, mask_id: idOf(made), amount: 150 });
    expect(out.json["mask"]).toMatchObject({ amount: 150, sliders: { "local.exposure": 1 } });
    expect(masks().map((m) => m["CorrectionAmount"])).toEqual([1, 1.5]);
    expect(masks().find((m) => m.CorrectionID === other)).toEqual(otherBefore);
    expect(readLog().passes.at(-1)).toMatchObject({ mask: { before: { amount: 40 }, after: { amount: 150 } } });
    expect((await manager.editMask({ ...pass, mask_id: idOf(made), amount: 100 })).json["mask"]).not.toHaveProperty("amount");
  });

  it("outside 0 to 200 is refused before anything is written", async () => {
    await begin();
    const writes = lr.history.length;
    expect(await fails(manager.createMask({ ...pass, ...RADIAL, amount: 201 }))).toMatchObject({ code: "OUT_OF_RANGE" });
    expect(lr.history.length).toBe(writes);
  });

  it("that Lightroom does not keep puts the masks back, and the pass is not used", async () => {
    await begin();
    const id = idOf(await manager.createMask({ ...pass, ...RADIAL }));
    const before = structuredClone(masks());
    wrap("apply_settings", (real) => async (p, rid) => {
      for (const e of ((p["settings"] as Record<string, unknown>)[MASK_TABLE_KEY] ?? []) as Correction[]) e["CorrectionAmount"] = Math.min(1, Number(e["CorrectionAmount"]));
      return real(p, rid);
    });
    const err = await fails(manager.editMask({ ...pass, mask_id: id, amount: 180 }));
    expect(err).toMatchObject({ code: "WRITE_NOT_TAKEN", message: expect.stringContaining("put back") });
    expect(masks()).toEqual(before);
    expect(lr.history.at(-1)).toBe(`AVG ${SHORT} pass 2/4 mask amount revert`);
    expect((await manager.listMasks({ session_id: ID })).json).toMatchObject({ pass: "1/4" });
  });
});

describe("a mask's Glow", () => {
  it("is refused before Lightroom 16, with nothing written", async () => {
    await begin();
    const writes = lr.history.length;
    expect(await fails(manager.createMask({ ...pass, ...RADIAL, sliders: { "local.glow": 40 } }))).toMatchObject({ code: "FEATURE_UNAVAILABLE", message: expect.stringContaining("16.0") });
    expect(lr.history.length).toBe(writes);
  });

  it("is written on 16, and a mask without it does not carry the field", async () => {
    await begin();
    lightroom("16.1");
    await manager.createMask({ ...pass, ...RADIAL });
    expect(masks()[0]).not.toHaveProperty("LocalGlow");
    const out = await manager.createMask({ ...pass, ...RADIAL, sliders: { "local.glow": -40 } });
    expect(masks()[1]).toMatchObject({ LocalGlow: -0.4 });
    expect(out.json["mask"]).toMatchObject({ sliders: { "local.glow": -40 } });
  });

  it("that Lightroom drops takes the new mask out again", async () => {
    await begin();
    lightroom("16.1");
    wrap("apply_settings", (real) => async (p, rid) => {
      for (const e of ((p["settings"] as Record<string, unknown>)[MASK_TABLE_KEY] ?? []) as Correction[]) delete e["LocalGlow"];
      return real(p, rid);
    });
    expect(await fails(manager.createMask({ ...pass, ...RADIAL, sliders: { "local.glow": 40 } }))).toMatchObject({ code: "WRITE_NOT_TAKEN", message: expect.stringContaining("local.glow") });
    expect(masks()).toEqual([]);
  });
});

describe("lr_balance_mask", () => {
  const twoMasks = async (guardrails = {}): Promise<string> => {
    await begin(guardrails);
    const id = idOf(await manager.createMask({ ...pass, ...RADIAL, amount: 80 }));
    await manager.createMask({ ...pass, ...RADIAL, name: "other" });
    return id;
  };

  it("shows each Amount with the current one on one sheet, uses no pass and puts the masks back", async () => {
    amountBrightens(0.4);
    const id = await twoMasks({ clip_high_pct: 100, clip_low_pct: 100 });
    const before = structuredClone(masks());
    const out = await manager.balanceMask({ session_id: ID, mask_id: id, amounts: [0, 40, 160] });
    const rows = out.json["amounts"] as Array<{ amount: number; current?: true; metrics: { luma_mean: number } }>;
    expect(rows.map((r) => [r.amount, r.current ?? false])).toEqual([[0, false], [40, false], [80, true], [160, false]]);
    expect(rows.map((r) => r.metrics.luma_mean)).toEqual(rows.map((r) => r.metrics.luma_mean).sort((a, b) => a - b));
    expect(out.image).toBeInstanceOf(Buffer);
    expect(out.json).toMatchObject({ pass: "2/4", pass_used: false });
    expect(out.json["history_names"]).toEqual(["0 %", "40 %", "160 %", "revert"].map((n) => `AVG ${SHORT} mask balance ${n}`));
    expect(masks()).toEqual(before);
    expect((await manager.editMask({ ...pass, mask_id: id, amount: 40 })).json).toMatchObject({ pass: "3/4", mask: { amount: 40 } });
  });

  it("marks an Amount the guardrail would undo", async () => {
    amountBrightens(3);
    await begin();
    const id = idOf(await manager.createMask({ ...pass, ...RADIAL, amount: 0 }));
    const out = await manager.balanceMask({ session_id: ID, mask_id: id, amounts: [2, 200] });
    const rows = out.json["amounts"] as Array<{ amount: number; over_limit?: string }>;
    expect(rows.map((r) => r.over_limit !== undefined)).toEqual([false, false, true]);
    expect(rows[2]?.over_limit).toContain("over the limit");
  });

  it("puts the masks back when a render fails half-way", async () => {
    const id = await twoMasks();
    const before = structuredClone(masks());
    let n = 0;
    wrap("export_preview", (real) => async (p, rid) => (++n === 2 ? { ok: false, error: { code: "INTERNAL_ERROR", message: "no render", recoverable: false } } : real(p, rid)));
    await fails(manager.balanceMask({ session_id: ID, mask_id: id }));
    expect(masks()).toEqual(before);
    expect(lr.history.at(-1)).toBe(`AVG ${SHORT} mask balance revert`);
  });

  it("says so when putting the masks back fails too, with the Amount to set (Greptile, PR #463)", async () => {
    await begin();
    const id = idOf(await manager.createMask({ ...pass, ...RADIAL }));
    let down = false;
    wrap("export_preview", () => async () => ((down = true), { ok: false, error: { code: "INTERNAL_ERROR", message: "no render", recoverable: false } }));
    wrap("apply_settings", (real) => async (p, rid) => (down ? { ok: false, error: { code: "INTERNAL_ERROR", message: "no write", recoverable: false } } : real(p, rid)));
    const err = await fails(manager.balanceMask({ session_id: ID, mask_id: id, amounts: [50] }));
    expect(err.message).toContain("no render");
    expect(err.message).toContain(`lr_edit_mask mask_id "${id}", amount 100`);
    expect(err.details).toMatchObject({ mask_put_back: false, amount_before: 100 });
    expect(readLog().failures.map((f) => f.stage)).toContain("mask balance (put back)");
  });

  it("puts the masks back when the original goes offline during a render", async () => {
    const id = await twoMasks();
    const before = structuredClone(masks());
    let n = 0;
    wrap("export_preview", (real) => async (p, rid) => {
      if (++n === 2) lr.missing.add(lr.uuid);
      return real(p, rid);
    });
    expect(await fails(manager.balanceMask({ session_id: ID, mask_id: id }))).toMatchObject({ code: "ORIGINAL_MISSING" });
    expect(masks()).toEqual(before);
  });

  it("puts the masks back when Lightroom does not keep an Amount", async () => {
    const id = await twoMasks();
    const before = structuredClone(masks());
    wrap("apply_settings", (real) => async (p, rid) => {
      for (const e of ((p["settings"] as Record<string, unknown>)[MASK_TABLE_KEY] ?? []) as Correction[]) e["CorrectionAmount"] = Math.min(1, Number(e["CorrectionAmount"]));
      return real(p, rid);
    });
    expect(await fails(manager.balanceMask({ session_id: ID, mask_id: id, amounts: [150] }))).toMatchObject({ code: "WRITE_NOT_TAKEN" });
    expect(masks()).toEqual(before);
  });

  it("leaves a change the user made meanwhile alone", async () => {
    const id = await twoMasks();
    let n = 0;
    wrap("export_preview", (real) => async (p, rid) => {
      if (++n === 1) (masks()[1] as Correction)["CorrectionName"] = "the user's";
      return real(p, rid);
    });
    expect(await fails(manager.balanceMask({ session_id: ID, mask_id: id, amounts: [0, 150] }))).toMatchObject({ code: "MASKS_CHANGED" });
    expect(masks()[1]?.["CorrectionName"]).toBe("the user's");
    expect(lr.history.at(-1)).toBe(`AVG ${SHORT} mask balance 0 %`);
  });

  it("refuses a hidden mask and an unknown id, with nothing written", async () => {
    const id = await twoMasks();
    await manager.editMask({ ...pass, mask_id: id, active: false });
    const writes = lr.history.length;
    expect(await fails(manager.balanceMask({ session_id: ID, mask_id: id }))).toMatchObject({ code: "INVALID_ARGUMENTS" });
    expect(await fails(manager.balanceMask({ session_id: ID, mask_id: "nope" }))).toMatchObject({ code: "MASK_NOT_FOUND" });
    expect(lr.history.length).toBe(writes);
  });
});
