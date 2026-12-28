// Photo locks in the simulated Lightroom (issue #403): the check Dispatch.lua makes before each handler, read from
// Locks.lua's own lists, and lock_photo. Call it once per test, after the harness and any handler of the test's own.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FakePlugin, FakeReply } from "./fake-plugin.js";
import type { LightroomSim } from "./lightroom-sim.js";

export const locksLua = readFileSync(fileURLToPath(new URL("../../../plugin/LrC-AVG.lrplugin/Locks.lua", import.meta.url)), "utf8");
const names = (list: string): string[] => (new RegExp(`Locks\\.${list} = set \\[\\[([\\s\\S]*?)\\]\\]`).exec(locksLua)?.[1] ?? "").trim().split(/\s+/);
export const CHECKED = names("CHECKED");
export const EXEMPT = names("EXEMPT");
const PUT_BACK = ["apply_settings", "apply_snapshot", "delete_snapshot", "mask_controller"];

/** The locked photos, by uuid. `broken`: a plugin that says a photo is locked and edits it anyway. */
export function installLocks(plugin: FakePlugin, lr: LightroomSim, broken = false): Set<string> {
  const locked = new Set<string>();
  const refusal = (name: string): FakeReply => ({ ok: false, error: { code: "edit_protected", message: `${name} is locked against AI edits, so nothing was changed.`, recoverable: false } });
  const unknown = (name: string): FakeReply => ({ ok: false, error: { code: "unknown_command", message: `unknown command ${name}`, recoverable: false } });
  if (!broken) {
    for (const name of CHECKED) {
      const inner = plugin.handlers.get(name);
      if (name === "undo_last_step") continue;
      plugin.handlers.set(name, (p, id) => {
        const uuids = (p["photo_uuids"] ?? [p["photo_uuid"] ?? p["target_uuid"] ?? lr.selected]) as string[];
        const held = uuids.filter((u) => locked.has(u));
        return held.length > 0 && !(PUT_BACK.includes(name) && p["put_back"] === true) ? refusal(held.join(", ")) : (inner?.(p, id) ?? unknown(name));
      });
    }
  }
  for (const name of ["get_context", "get_metadata"]) {
    const inner = plugin.handlers.get(name);
    plugin.handlers.set(name, async (p, id) => {
      const reply = inner ? await inner(p, id) : ({ ok: true, payload: { uuid: p["photo_uuid"] } } as const);
      if (reply === "silent" || !reply.ok) return reply;
      const payload = reply.payload as { uuid?: string };
      return { ok: true, payload: { ...payload, ...(locked.has(String(payload.uuid)) ? { edit_protected: true } : {}) } };
    });
  }
  plugin.handlers.set("lock_photo", (p) => {
    const uuid = String(p["photo_uuid"]);
    const before = locked.has(uuid);
    locked.add(uuid);
    return { ok: true, payload: { uuid, filename: "a.NEF", before, after: true } };
  });
  return locked;
}
