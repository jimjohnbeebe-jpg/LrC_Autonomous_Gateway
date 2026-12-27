// "Make these look like that one" as lr_help item 11 says it (issue #368): lr_get_metadata raw, then lr_sync_series with
// those settings and the parameter_mask item 11 names. Simulated; in Lightroom [unverified].

import { expect, it } from "vitest";
import { TOOL_DEFS } from "../src/mcp/index.js";
import { MASK_TABLE_KEY } from "../src/params/mask-table.js";
import { captureTable } from "./helpers/lightroom-sim-masks.js";
import { addCopy, clean, lr, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const run = async (name: string, args: Record<string, unknown>) => {
  const def = TOOL_DEFS.find((d) => d.name === name);
  if (!def) throw new Error(name);
  return (await def.run(tools, def.schema.parse(args) as Record<string, unknown>)).json;
};

it("copies the look in two calls and leaves white balance, lens, crop and masks alone", async () => {
  clean();
  const help = JSON.stringify(await run("lr_help", {}));
  const groups = JSON.parse(/parameter_mask (\[[^\]]*basic_tone[^\]]*\])/.exec(help.replaceAll("\\\"", "\""))?.[1] ?? "[]") as string[];
  expect(groups).toContain("basic_tone");
  expect(groups.filter((g) => ["white_balance", "lens", "detail"].includes(g))).toEqual([]);
  const own = { Contrast2012: 0, Temperature: 4100, Tint: -9, LensProfileEnable: 0, CropLeft: 0.1, [MASK_TABLE_KEY]: [structuredClone(captureTable[0])] };
  const target = addCopy(1, own);
  Object.assign(lr.settings, { Contrast2012: 33, Temperature: 7000, LensProfileEnable: 1, [MASK_TABLE_KEY]: structuredClone(captureTable) });
  const read = await run("lr_get_metadata", { uuids: ["SIM-UUID"], raw: true });
  const look = ((read["photos"] as Array<Record<string, unknown>>)[0]?.["develop"] as Record<string, unknown>)["settings"];
  const out = await run("lr_sync_series", { source: { settings: look }, targets: { uuids: [target] }, parameter_mask: groups, adaptive_exposure: false, return_image: "none" });
  expect(out).toMatchObject({ applied: 1, skipped: [] });
  const now = (lr.copies.get(target) as { settings: Record<string, unknown> }).settings;
  expect(now["Contrast2012"]).toBe(33);
  expect(now).toMatchObject({ ...own, Contrast2012: 33 });
});
