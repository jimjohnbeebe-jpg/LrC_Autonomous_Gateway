// `npm run locks:check` (issue #403) runs to its end against the simulated Lightroom with a stand-in of the plugin's lock.
// It shows that the harness works, not what Lightroom does.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import type { Step } from "../src/devtools/library-check.js";
import { afterSteps, differences, lockSteps, onLastCopy, undoSteps } from "../src/devtools/locks-check.js";
import { installLocks } from "./helpers/locks-sim.js";
import { clean, client, lr, plugin, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

/** The three runs in a row; between them the user locks, then unlocks, the copy the first run made. */
async function run(broken: boolean, again = false): Promise<Step[]> {
  clean();
  await client.waitConnected(2000);
  lr.pluginVersion = "0.41.0";
  const ok = (payload: unknown) => ({ ok: true as const, payload });
  let locked = new Set<string>();
  let made = 0;
  let rating = 0;
  let was = 0;
  plugin.handlers.set("search_photos", () => ok({ count: 1, photos: [{ uuid: "SIM-UUID", local_id: 1, filename: "a.NEF", is_virtual_copy: false }] }));
  plugin.handlers.set("copy_photo", (p) => {
    const uuid = `SIM-COPY-${++made}`;
    lr.copies.set(uuid, { uuid, local_id: 100 + made, copy_name: String(p["copy_name"]), settings: structuredClone(lr.settings) });
    return ok({ uuid: p["photo_uuid"], status: "copied", copy: { uuid, local_id: 100 + made, copy_name: p["copy_name"], is_virtual_copy: true, identity_ok: true, ...(locked.has(String(p["photo_uuid"])) ? { lock_released: true } : {}) } });
  });
  plugin.handlers.set("remove_photos", (p) => {
    for (const u of p["photo_uuids"] as string[]) lr.copies.delete(u);
    return ok({ status: "removed", removed: p["photo_uuids"], not_removed: [], missing: [] });
  });
  plugin.handlers.set("list_snapshots", (p) => ok({ uuid: p["photo_uuid"], snapshots: [{ id: "SNAP-1", name: "AVG lock check" }] }));
  plugin.handlers.set("get_metadata", (p) => ok({ uuid: p["photo_uuid"], rating }));
  plugin.handlers.set("set_rating", (p) => {
    [was, rating] = [rating, Number(p["rating"])];
    return ok({ uuid: p["photo_uuid"], before: was, after: rating });
  });
  plugin.handlers.set("undo_last_step", () => {
    if (rating === was && !broken) return { ok: false as const, error: { code: "edit_protected", message: "locked", recoverable: false } };
    rating = was;
    return ok({ undone: true, can_undo: true, locked_again: 0 });
  });
  locked = installLocks(plugin, lr, broken);
  const steps: Step[] = [];
  const outDir = path.join(tmp, "check", "t");
  mkdirSync(outDir, { recursive: true });
  const c = { client, tools, steps, say: () => undefined, catalogPath: "D:\\Checks\\Checks.lrcat", outDir, stamp: "t" };
  await lockSteps(c, 0);
  expect([...locked]).toEqual(["SIM-COPY-1"]);
  if (again) {
    // A second run takes the locked copy of the first, and leaves no other.
    steps.length = 0;
    await lockSteps(c, 0);
    expect([...locked]).toEqual(["SIM-COPY-1"]);
    expect([...lr.copies.keys()]).toEqual(["SIM-COPY-1"]);
  }
  await onLastCopy(undoSteps)(c);
  locked.clear();
  await onLastCopy(afterSteps)(c);
  return steps;
}

it("passes with a plugin that holds the lock, and leaves nothing behind after its last part", async () => {
  const steps = await run(false);
  expect(steps.filter((s) => !s.ok)).toEqual([]);
  expect(steps).toHaveLength(8);
  expect(lr.copies.size).toBe(0);
});

it("fails with a plugin that names the lock and edits the photo anyway", async () => {
  expect((await run(true)).filter((s) => !s.ok).map((s) => s.step)).toEqual(expect.arrayContaining([expect.stringContaining("refuses the bare commands")]));
});

it("takes the copy an earlier run left locked, instead of leaving another", async () => {
  const steps = await run(false, true);
  expect(steps.filter((s) => !s.ok)).toEqual([]);
  expect(steps).toHaveLength(8);
});

it("names each setting that differs with both values, whatever the order of the names", () => {
  expect(differences({ a: 1, b: { x: 1, y: [2] } }, { b: { y: [2], x: 1 }, a: 1 })).toEqual({});
  expect(differences({ a: 1, b: 2, c: [1] }, { a: 1, b: 3, c: [1, 2], d: false })).toEqual({ b: { before: 2, after: 3 }, c: { before: [1], after: [1, 2] }, d: { before: null, after: false } });
});
