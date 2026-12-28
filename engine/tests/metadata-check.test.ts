// The steps of `npm run metadata:check` (issues #352, #359) against the simulated Lightroom: they pass when the tools tell
// what Lightroom holds, whatever Lightroom does, and fail when a write is lost or a tool says otherwise.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import type { Step } from "../src/devtools/library-check.js";
import { METADATA_CHECK } from "../src/devtools/metadata-check.js";
import { client, lr, plugin, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

async function run(): Promise<{ wrong: string[]; said: string }> {
  const steps: Step[] = [];
  const said: string[] = [];
  const outDir = path.join(tmp, "out");
  mkdirSync(outDir, { recursive: true });
  await METADATA_CHECK.steps({ tools, client, say: (l) => said.push(l), steps, photos: ["SIM-UUID", "SIM-LIB-3"], prefix: "AVGmetadata", outDir });
  return { wrong: steps.filter((s) => !s.ok).map((s) => `${s.step}: ${(s.detail as { wrong: string[] }).wrong.join("; ")}`), said: said.join("\n") };
}

it("passes on a Lightroom that keeps everything", async () => {
  const { wrong, said } = await run();
  expect(wrong).toEqual([]);
  expect(said).toMatch(/did not keep as written: none/);
  expect(said).toMatch(/keeps the old altitude/);
  expect(said).toMatch(/altitude can be cleared/);
});

it("passes, and says so, when a coded field is reworded and copyrighted is dropped", async () => {
  lr.library.metadata.keeps = (k, v) => (k === "modelReleaseStatus" && v === "MR-NON" ? "None" : k === "copyrightState" ? "unknown" : v);
  const { wrong, said } = await run();
  expect(wrong).toEqual([]);
  expect(said).toMatch(/model_release_status \(holds "None"\)/);
  expect(said).toMatch(/"copyrighted" is held as "unknown"/);
});

it("fails when a plain text field is lost, and when the tool does not say what Lightroom holds", async () => {
  lr.library.metadata.keeps = (k, v) => (k === "creatorPhone" ? "" : v);
  expect((await run()).wrong).toEqual([expect.stringMatching(/every plain text field kept/)]);
  lr.library.metadata.keeps = (_, v) => v;
  const real = plugin.handlers.get("set_gps")!;
  plugin.handlers.set("set_gps", (p, id) => (p["clear_altitude"] ? { ok: true, payload: { uuid: p["photo_uuid"], before: false, after: false, before_more: { altitude: 1, direction: false }, after_more: { altitude: false, direction: false } } } : real(p, id)));
  expect((await run()).wrong.join()).toMatch(/clearing the altitude alone: the tool says what Lightroom holds/);
});
