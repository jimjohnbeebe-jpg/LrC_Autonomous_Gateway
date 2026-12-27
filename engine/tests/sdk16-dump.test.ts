// Issue #345: npm run sdk16:dump says a step failed when Lightroom did not do it, and changed() compares two tables.

import { expect, it } from "vitest";
import type { BridgeClient } from "../src/bridge/index.js";
import { changed, GLOW, runDump, type DumpDeps } from "../src/devtools/sdk16-dump.js";

type Json = Record<string, unknown>;

/** A photo that has every key; `takes`: whether a write lands. */
function fake(takes: boolean): BridgeClient {
  const settings: Json = { ...Object.fromEntries(GLOW.map((k) => [k, 0])), ReshapeAmount: 0, HDREditMode: 0, MaskGroupBasedCorrections: [{ CorrectionID: "M1" }] };
  const request = (name: string, a: Json): Promise<unknown> => {
    if (name === "get_settings") return Promise.resolve({ settings: { ...settings } });
    if (name === "set_develop_settings") {
      if (takes) Object.assign(settings, a["settings"]);
      return Promise.resolve({ status: takes ? "set" : "failed" });
    }
    if (name === "get_develop_range") return Promise.resolve({ ranges: takes ? (a["params"] as { name: string }[]).map(({ name: n }) => ({ name: n, min: 0, max: 100 })) : [] });
    if (name === "mask_controller") return Promise.resolve({ after: takes ? Object.fromEntries((a["read"] as string[]).map((k) => [k, 0])) : {} });
    return Promise.resolve({});
  };
  return { request, hello: () => ({ lrc_version: "16.1" }) } as unknown as BridgeClient;
}
const run = async (takes: boolean): Promise<string[]> => {
  const photo = (uuid: string) => ({ uuid, filename: uuid });
  const deps: DumpDeps = { client: fake(takes), raw: photo("R"), rendered: photo("J"), stamp: "s", say: () => {}, save: () => {} };
  return (await runDump(deps)).filter((s) => !s.ok).map((s) => s.step);
};

it("passes every step when Lightroom takes the writes", async () => {
  expect(await run(true)).toEqual([]);
});

it("fails every write, range and mask step when Lightroom does none of it", async () => {
  const failed = await run(false);
  expect(failed).toEqual(expect.arrayContaining(["raw-default: ranges", "raw: Glow 40 alone", "jpeg: GlowStyle 4", "raw: ReshapeAmount 30", "raw: a sky mask and its color grading values"]));
});

it("names only the keys that differ", () => {
  expect(changed({ a: 1, b: 2 }, { a: 1, b: 3, c: 4 })).toEqual({ b: { before: 2, after: 3 }, c: { before: null, after: 4 } });
});
