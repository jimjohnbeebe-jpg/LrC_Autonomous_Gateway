// `npm run develop-panels:probe` without Lightroom: its build guard, its stop at a failed basic step, and its calls
// against the simulator with the settings Lightroom gave for a raw just imported.

import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { chart } from "../src/devtools/develop-panels-chart.js";
import type { Check } from "../src/devtools/develop-panels-check.js";
import { PROBE, runProbe, wrongBuild, type ProbeStep } from "../src/devtools/develop-panels-probe.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { installDevelop } from "./helpers/develop-sim.js";
import { client, logDir, lr, manager, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
const HEAD = "3046d9d0000000000000000000000000000000aa";

it("takes only the build it was meant for, unchanged", () => {
  expect(wrongBuild(["--build", "3046d9d"], HEAD, "")).toBeNull();
  expect(wrongBuild(["--build", "aaaaaaa"], HEAD, "")).toMatch(/on build 3046d9d, not aaaaaaa/);
  expect(wrongBuild(["--build", "3046d9d"], HEAD, "M engine/src/a.ts")).toMatch(/changed since: M engine/);
  for (const argv of [[], ["--build"], ["--build", "--probe"]]) expect(wrongBuild(argv, HEAD, "")).toMatch(/must end with --build/);
});

const base = (): Check => ({ tools: {} as Tools, photos: { hills: "u1", rocks: "u2", chart: "u3", chartCopy: "u4", rocksName: "a" }, outDir: "", render: () => chart(), select: () => Promise.resolve(), say: () => undefined, ask: () => Promise.reject(new Error("the probe asks nothing")), steps: [], answers: [] });

it("goes on after a step only that tool rests on, and stops at a failed basic one", async () => {
  const one = (name: string, ok: boolean, basic?: true): ProbeStep => ({ name, ...(basic ? { basic } : {}), expect: "e", otherwise: "o", run: () => Promise.resolve({ checks: { ok }, detail: null }) });
  const c = base();
  expect(await runProbe(c, [one("a", true, true), one("b", false), one("c", false, true), one("d", true), one("e", true)])).toEqual({ not_run: ["d", "e"] });
  expect(c.steps.map((s) => [s.step, s.ok])).toEqual([["a", true], ["b", false], ["c", false]]);
});

it("makes calls the tools take, on a raw just imported", async () => {
  installDevelop(plugin, lr);
  lr.settings = (JSON.parse(readFileSync(new URL("./fixtures/fresh-raw-nef.json", import.meta.url), "utf8")) as { settings: Record<string, unknown> }).settings;
  await client.request("create_virtual_copies", { target_uuid: lr.uuid, names: ["AVG a", "AVG b"] });
  const outDir = path.join(tmp, "probe");
  mkdirSync(outDir, { recursive: true });
  const tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessions: manager, sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) } as ConstructorParameters<typeof Tools>[0]);
  const c: Check = { ...base(), tools, outDir, photos: { hills: lr.uuid, rocks: [...lr.copies.keys()][0] as string, chart: "", chartCopy: "", rocksName: "a" } };
  await runProbe(c, PROBE.map(({ basic: _, ...s }) => s)); // every step, whatever the simulator does not do
  if (process.env["DUMP"]) console.log(c.steps.map((s) => `${s.ok} ${s.step} ${JSON.stringify(s.detail).slice(0, 700)}`).join("\n"));
  expect(c.steps).toHaveLength(PROBE.length);
  expect(JSON.stringify(c.steps)).not.toMatch(/INVALID_ARGUMENTS|unrecognized_keys|PIPELINE_UNKNOWN/);
}, 60_000);
