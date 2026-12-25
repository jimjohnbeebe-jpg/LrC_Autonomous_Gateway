// `npm run audit:check` (GitHub issue #309 group 4) without Lightroom; the Lightroom run is docs\reports\phase11\AUDIT-309.md.

import { expect, it } from "vitest";
import { readOnly, runSteps, type Check } from "../src/devtools/audit-check.js";
import type { StepLog } from "../src/devtools/library-check.js";
import type { Tools } from "../src/mcp/index.js";
import { plugin, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const P = { one: "ONE", sameA: "SA", sameB: "SB", lost: "LOST" };
const base = { virtual_copy: false, original: true, smart_preview: "absent", copyright: false, usage_terms: false, alt_text: false, gps: false, ai_pending: 0, ai_failed: 0 };
/** What the plugin should say about the check's photos, among one of somebody else's. */
const truth = () => [
  { ...base, uuid: "ONE", filename: "one.NEF", smart_preview: "present", copyright: true, alt_text: true, gps: true },
  { ...base, uuid: "COPY", filename: "one.NEF", virtual_copy: true, copy_name: "AVG audit check" },
  { ...base, uuid: "SA", filename: "same.JPG" }, { ...base, uuid: "SB", filename: "same.JPG" },
  { ...base, uuid: "LOST", filename: "lost.JPG", original: false }, { ...base, uuid: "OTHER", filename: "other.JPG", original: false },
];

function answer(photos: Array<Record<string, unknown>>): void {
  plugin.handlers.set("audit_photos", (p) => ({ ok: true as const, payload: { catalog_path: "C:\\x.lrcat", count: photos.length, photos: photos.slice(p["offset"] as number, (p["offset"] as number) + 4) } }));
  plugin.handlers.set("get_publish_status", () => ({ ok: true as const, payload: { count: 0, services: [] } }));
}
const log = (t: Tools): StepLog => ({ tools: t, say: () => undefined, steps: [] });
const wrong = (c: StepLog, i: number): unknown => (c.steps[i]?.detail as { wrong: string[] }).wrong;

it("passes the audit that is right and names the check that is not", async () => {
  answer(truth());
  let hidden = 0;
  const c: Check = { ...log(tools), photos: P, hide: () => void hidden++ };
  await runSteps(c);
  expect(hidden).toBe(1);
  expect(wrong(c, 1)).toEqual([]);
  // Arguments a tool's own schema refuses reach here as INTERNAL_ERROR (library-check.ts call).
  expect(JSON.stringify(c.steps[0]?.detail)).not.toContain("INTERNAL_ERROR");
  answer(truth().map((p) => (p.uuid === "LOST" ? { ...p, original: true } : p)));
  const bad: Check = { ...log(tools), photos: P, hide: () => undefined };
  await runSteps(bad);
  expect(wrong(bad, 1)).toEqual(["offline_original"]);
});

it("passes no step when every tool fails", async () => {
  const c: Check = { ...log({} as Tools), photos: P, hide: () => undefined };
  await runSteps(c);
  await readOnly(c);
  expect(c.steps.map((s) => s.ok)).toEqual([false, false, false]);
});

it("reads only, and keeps no photo's name", async () => {
  answer(truth());
  const before = plugin.received.length;
  const c = log(tools);
  await readOnly(c);
  expect(c.steps[0]?.ok).toBe(true);
  expect(new Set(plugin.received.slice(before).map((r) => r.name))).toEqual(new Set(["audit_photos", "get_publish_status"]));
  expect(JSON.stringify(c.steps)).not.toMatch(/same\.JPG|LOST/);
});
