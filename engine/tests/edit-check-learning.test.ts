// `npm run edit:check -- learning`'s steps (src/devtools/edit-check-learning.ts) against the simulated Lightroom,
// so the harness is known to run before it meets the real one.

import path from "node:path";
import { expect, it } from "vitest";
import { run } from "../src/devtools/edit-check-learning.js";
import type { Step } from "../src/devtools/library-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { Tools } from "../src/mcp/index.js";
import { MemoryStore } from "../src/memory/index.js";
import { PreviewService } from "../src/preview/index.js";
import { clean, client, logDir, lr, map, tmp, useSessionHarness } from "./helpers/session-harness.js";

useSessionHarness();

it("passes on the simulator", async () => {
  clean();
  lr.settings["Vibrance"] = 0;
  const memory = new MemoryStore(path.join(tmp, "memory"));
  const tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map }), sessionLogDir: logDir, memory, sweepMemory: () => void memory.sweep(logDir), engineVersion: "test", ensureBridge: () => client.waitConnected(2000).then(() => undefined) });
  const steps: Step[] = [];
  await run({ client, map, tools, stamp: "t", say: () => {}, steps, uuids: [lr.uuid] });
  expect(steps.map((s) => [s.step, (s.detail as { wrong: string[]; seen: unknown }).wrong, (s.detail as { seen: unknown }).seen])).toEqual(steps.map((s) => [s.step, [], expect.anything()]));
  expect(steps).toHaveLength(4);
}, 60_000);
