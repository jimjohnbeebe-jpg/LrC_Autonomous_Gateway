// `npm run syncmasks:check`'s steps (engine\src\devtools\syncmasks-check.ts, issue #274) against the simulated Lightroom,
// whose renders show no mask: everything read from the mask tables must hold, and only the measured sky may not.

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import type { Step } from "../src/devtools/library-check.js";
import { runSyncMasks } from "../src/devtools/syncmasks-check.js";
import { PreviewService } from "../src/preview/index.js";
import { MASK_TABLE_KEY } from "../src/params/mask-table.js";
import { addCopy, client, lr, map, plugin, tmp, tools, useSyncHarness } from "./helpers/sync-harness.js";

useSyncHarness();

it("finds every table step as expected, and does not pass a sky it could not see darken", async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), "lrc-avg-syncmasks-test-"));
  try {
    lr.settings[MASK_TABLE_KEY] = [];
    const bare = { [MASK_TABLE_KEY]: [], Contrast2012: 0 };
    plugin.handlers.set("copy_photo", () => ({ ok: true, payload: { status: "copied", uuid: "x", copy: { uuid: addCopy(3, bare), local_id: 103, identity_ok: true } } }));
    const steps: Step[] = [];
    await runSyncMasks({ client, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), map, out, stamp: "t", say: () => {} }, tools, { a: String(lr.uuid), b: addCopy(1, bare), c: addCopy(2, bare) }, steps);
    expect(steps.map((s) => (s.detail as { wrong: string[] }).wrong)).toEqual([[], ["the target's own sky darkened"], [], []]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
