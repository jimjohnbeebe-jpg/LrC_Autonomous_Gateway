// `npm run catalog-guard:check` (issue #354) runs to its end against a stand-in of the plugin's guard. It shows that the
// harness works, not what Lightroom does.

import path from "node:path";
import { expect, it, vi } from "vitest";
import { guardSteps } from "../src/devtools/catalog-guard-check.js";
import type { Step } from "../src/devtools/library-check.js";
import { client, plugin, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

const OPEN = "D:\\Checks\\Checks.lrcat";
const flat = (s: string): string => s.replaceAll("/", "\\").toLowerCase();

/** CatalogGuard.lua in short. `broken`: a plugin that says no in its state but lets the writes through. */
async function run(broken: boolean): Promise<Step[]> {
  let list = "";
  const state = () => {
    if (list === "") return { path: OPEN, limited: false, allowed: true, catalogs: [] };
    if (!/^[a-z]:/i.test(list)) return { path: OPEN, limited: true, allowed: false, catalogs: [], problem: `"${list}" is not a full path` };
    return { path: OPEN, limited: true, allowed: flat(OPEN) === flat(list) || flat(OPEN).startsWith(`${flat(list)}\\`), catalogs: [list] };
  };
  const ok = (payload: unknown) => ({ ok: true as const, payload });
  await client.waitConnected(2000);
  vi.spyOn(client, "hello").mockReturnValue({ ...(client.hello() as NonNullable<ReturnType<typeof client.hello>>), catalog_path: OPEN, catalog_guard: true });
  plugin.handlers.set("catalog_guard", (p) => {
    if (typeof p["try_list"] === "string") list = p["seconds"] === 0 ? "" : p["try_list"];
    return ok(state());
  });
  plugin.handlers.set("get_catalog_info", () => ok({ path: OPEN, platform: "windows", guard: state() }));
  plugin.handlers.set("get_metadata", (p) => ok({ uuid: p["photo_uuid"], rating: 2 }));
  plugin.handlers.set("set_rating", (p) =>
    state().allowed || broken ? ok({ uuid: p["photo_uuid"], before: 2, after: 2 }) : { ok: false, error: { code: "catalog_not_allowed", message: "no", recoverable: false } },
  );
  const steps: Step[] = [];
  await guardSteps({ client, tools, steps, say: () => undefined, catalogPath: OPEN, outDir: path.join(tmp, "out"), stamp: "t" });
  expect(list).toBe("");
  return steps;
}

it("passes with a plugin that keeps to the list, and leaves no list behind", async () => {
  const steps = await run(false);
  expect(steps.filter((s) => !s.ok)).toEqual([]);
  expect(steps).toHaveLength(6);
});

it("fails with a plugin that does not stop the command itself", async () => {
  expect((await run(true)).filter((s) => !s.ok)).toHaveLength(2);
});
