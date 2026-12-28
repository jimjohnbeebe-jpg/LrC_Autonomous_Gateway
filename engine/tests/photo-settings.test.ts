// What the unattended checks compare a photo's settings with (src/devtools/photo-settings.ts).

import { describe, expect, it } from "vitest";
import type { BridgeClient } from "../src/bridge/index.js";
import { changedSettings, settledSettings } from "../src/devtools/photo-settings.js";

const answers = (...list: object[]): BridgeClient => ({ request: async () => ({ settings: list.length > 1 ? list.shift() : list[0] }) }) as unknown as BridgeClient;
const now = async (): Promise<void> => undefined;

describe("changedSettings", () => {
  it("names what changed with both values, and takes another order of keys for no change", () => {
    const masks = [{ a: 1, b: { c: 2, d: 3 } }];
    expect(changedSettings({ Tint: 12, Masks: masks }, { Masks: [{ b: { d: 3, c: 2 }, a: 1 }], Tint: 12 })).toEqual({});
    expect(changedSettings({ Masks: masks }, { Masks: masks, Temperature: 4600 })).toEqual({ Temperature: { was: null, is: 4600 } });
    expect(Object.keys(changedSettings({ Masks: masks }, { Masks: [{ a: 1, b: { c: 2, d: 4 } }] }))).toEqual(["Masks"]);
  });
});

describe("settledSettings", () => {
  it("waits until Lightroom has filled everything in", async () => {
    expect(await settledSettings(answers({}, {}, { Tint: 1 }, { Tint: 12 }), "A", now)).toEqual({ Tint: 12 });
  });
  it("gives up on settings that never hold still", async () => {
    let n = 0;
    const restless = { request: async () => ({ settings: { Tint: n++ } }) } as unknown as BridgeClient;
    await expect(settledSettings(restless, "A", now)).rejects.toThrow(/did not come to rest/);
  });
});
