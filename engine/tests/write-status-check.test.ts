// The lr_get_write_status steps of `npm run audit:check` without Lightroom; the Lightroom run is docs\reports\phase11\WRITE-STATUS-309.md.

import path from "node:path";
import { expect, it } from "vitest";
import { runStatusSteps, type CutCheck } from "../src/devtools/write-status-check.js";
import { IntentLibrary } from "../src/intents/index.js";
import { WriteJournal } from "../src/log/index.js";
import { Tools } from "../src/mcp/index.js";
import { PreviewService } from "../src/preview/index.js";
import { client, logDir, map, plugin, tmp, useSessionHarness, userDir } from "./helpers/session-harness.js";

useSessionHarness();

/** The steps against a plugin that builds Smart Previews and, unless `forgets`, remembers how its commands went. */
async function steps(forgets: boolean): Promise<Array<{ ok: boolean; wrong: string[] }>> {
  const journal = new WriteJournal(path.join(tmp, "writes.jsonl"));
  const tools = new Tools({ client, map, previews: new PreviewService(client, { previewDir: path.join(tmp, "previews") }), intents: new IntentLibrary({ map, userDir }), sessionLogDir: logDir, engineVersion: "test", ensureBridge: () => client.waitConnected(5000).then(() => undefined), journal });
  const present = new Set(["ONE"]);
  const did = new Set<string>();
  let slow = false;
  plugin.handlers.set("set_rating", (p) => ({ ok: true as const, payload: { uuid: p["photo_uuid"], filename: "x", before: 0, after: p["rating"] } }));
  plugin.handlers.set("smart_preview", async (p, id) => {
    const uuid = p["photo_uuid"] as string;
    const state = () => (present.has(uuid) ? "present" : "absent");
    const before = state();
    if (p["action"] === "build" && uuid === "ONE" && slow) await new Promise((r) => setTimeout(r, 200));
    if (p["action"] === "build") present.add(uuid);
    if (p["action"] === "remove") [slow] = [present.delete(uuid)];
    did.add(id);
    return { ok: true as const, payload: { uuid, filename: "x", original: "online", before, ...(p["action"] === "status" ? {} : { after: state() }) } };
  });
  plugin.handlers.set("write_status", (p) => ({ ok: true as const, payload: { commands: (p["ids"] as string[]).filter((id) => !forgets && did.has(id)).map((id) => ({ id, name: "smart_preview", state: "answered" })) } }));
  const c: CutCheck = {
    tools, say: () => undefined, steps: [], settleMs: 400, photos: { one: "ONE", sameA: "SA", sameB: "SB", lost: "LOST" },
    cut: (name, nth, ms) => {
      let seen = 0;
      const observe = client.observe;
      client.observe = (id, sent, payload) => {
        if (sent === name && ++seen === nth) setTimeout(() => { client.stop(); client.start(); }, ms);
        return observe?.(id, sent, payload);
      };
    },
  };
  await runStatusSteps(c);
  return c.steps.map((s) => ({ ok: s.ok, wrong: (s.detail as { wrong: string[] }).wrong }));
}

it("passes when the status is right", async () => {
  expect(await steps(false)).toEqual([{ ok: true, wrong: [] }, { ok: true, wrong: [] }]);
});

it("names what is wrong when the plugin does not remember", async () => {
  expect((await steps(true))[1]?.wrong).toEqual(["Lightroom told that it finished the second"]);
});
