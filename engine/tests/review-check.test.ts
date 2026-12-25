// `npm run review:check` (GitHub issue #309 group 3) without Lightroom; the Lightroom run is docs\reports\phase11\REVIEW-309.md.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { chart, leans } from "../src/devtools/develop-panels-chart.js";
import { runSteps, scene, SCENE, walls, type Check } from "../src/devtools/review-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { findCorrections } from "../src/metrics/index.js";
import { PreviewService } from "../src/preview/index.js";
import { CATALOG, addCopy, installCompare, openCatalog } from "./helpers/compare-sim.js";
import { installDevelop } from "./helpers/develop-sim.js";
import { client, logDir, lr, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();
afterEach(() => void vi.unstubAllEnvs());

it("draws a scene whose dust and horizon the engine finds, and walls whose verticals it finds", async () => {
  const found = await findCorrections(await scene());
  expect(found.dust).toHaveLength(SCENE.dust.length);
  for (const [x, y] of SCENE.dust) expect(found.dust.some((d) => Math.hypot(d.x - x, d.y - y) < 0.02)).toBe(true);
  expect(found.horizon?.degrees).toBeCloseTo(SCENE.degrees, 0);
  const lean = await leans(await walls());
  expect([lean.red, lean.blue].map((v) => Math.round(v ?? 0))).toEqual([7, -7]);
  expect((await findCorrections(await walls())).verticals?.lines).toHaveLength(2);
});

it("passes no step when every tool fails, and still ends", async () => {
  const c = { tools: {} as Tools, photos: { hills: "u1", twin: "u2", rocks: "u3", scene: "u4", walls: "u5" }, prefix: "AVGx", rocksName: "AVGx-3-rocks.NEF", outDir: "Z:\\none", client: { request: () => Promise.reject(new Error("none")) }, render: () => chart(), say: () => undefined, steps: [] } as unknown as Check;
  await runSteps(c);
  expect(c.steps).toHaveLength(12);
  expect(c.steps.filter((s) => s.ok)).toEqual([]);
}, 60_000);

it("sends no argument or name the tools refuse, against the simulated Lightroom", async () => {
  vi.stubEnv("APPDATA", path.join(tmp, "no presets")); // not this PC's own export presets
  installDevelop(plugin, lr);
  installCompare(plugin, lr);
  openCatalog(client, CATALOG);
  plugin.handlers.set("get_publish_status", (p) => ({ ok: true, payload: p["collection_id"] !== undefined ? { count: 0, photos: [] } : p["service_id"] !== undefined ? { count: 1, collections: [{ collection_id: 7, path: "A" }] } : { count: 1, services: [{ service_id: 5, name: "Hard Drive" }] } }));
  const [twin, rocks, drawn, leaning] = ["AVG a", "AVG b", "AVG c", "AVG d"].map((n) => addCopy(lr, n)) as [string, string, string, string];
  // The two drawn photos rendered as they are, so that what lr_suggest_corrections says is handed on for real.
  const exact = plugin.handlers.get("export_preview")!;
  const drawings = new Map([[drawn, await scene()], [leaning, await walls()]]);
  plugin.handlers.set("export_preview", (p, id) => {
    const uuid = String(p["photo_uuid"] ?? p["target_uuid"]);
    const jpeg = drawings.get(uuid);
    if (!jpeg) return exact(p, id);
    const file = path.join(tmp, "previews", id, "drawn.jpg");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, jpeg);
    return { ok: true, payload: { uuid, path: file, export_ms: 5 } };
  });
  const outDir = path.join(tmp, "check");
  mkdirSync(outDir, { recursive: true });
  const c: Check = {
    tools: new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) }),
    photos: { hills: lr.uuid, twin, rocks, scene: drawn, walls: leaning }, prefix: "AVG", rocksName: "a.NEF",
    outDir, client, say: () => undefined, steps: [],
    render: async (_uuid, label) => {
      const jpeg = await chart();
      writeFileSync(path.join(outDir, `${label}.jpg`), jpeg);
      return jpeg;
    },
  };
  await runSteps(c);
  if (process.env["DUMP"]) writeFileSync(process.env["DUMP"], JSON.stringify(c.steps, null, 1));
  expect(JSON.stringify(c.steps)).not.toMatch(/UNKNOWN_PARAMETER|OUT_OF_RANGE|UNKNOWN_SDK_KEY|invalid_value|invalid_type|too_big|too_small|unrecognized_keys|PIPELINE_UNKNOWN|must be distinct|must differ/);
  const ok = c.steps.filter((s) => s.ok).map((s) => s.step);
  for (const name of ["lr_get_contact_sheet with a keeper", "lr_suggest_corrections finds the dust and the horizon", "lr_compare_edits, two variants and a reference", "lr_set_develop_settings: dry run, then what was approved", "lr_get_publish_status"]) expect(ok).toContain(name);
}, 60_000);
