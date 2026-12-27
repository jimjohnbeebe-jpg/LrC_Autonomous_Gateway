// copy_photo, apply_settings, set_develop_settings, search_photos and remove_photos (plugin Copies.lua, DevelopTools.lua, Library.lua, Remove.lua)
// on LightroomSim's own copies, for compare-edits.test.ts and develop-review.test.ts. Each fault replaces a handler or
// wraps it, so what is in the simulated catalog afterwards is what the engine left there.

import { isDeepStrictEqual } from "node:util";
import { vi } from "vitest";
import type { BridgeClient } from "../../src/bridge/index.js";
import { luaize, type LightroomSim } from "./lightroom-sim.js";
import { describePhoto } from "./lightroom-sim-catalog.js";
import type { FakePlugin, FakeReply } from "./fake-plugin.js";

/** Lightroom does not take this value (the key keeps what it had). */
export const REFUSED = 1000;
/** The catalog open in the simulated Lightroom. */
export const CATALOG = "D:\\Main\\Main.lrcat";
/** The plugin's hello naming `path` as the open catalog. */
export function openCatalog(client: BridgeClient, path: string): void {
  const hello = client.hello() as NonNullable<ReturnType<BridgeClient["hello"]>>;
  vi.spyOn(client, "hello").mockReturnValue({ ...hello, catalog_path: path });
}
const ok = (payload: unknown): FakeReply => ({ ok: true, payload });

export const refusal = (code: string, message: string): FakeReply => ({ ok: false, error: { code, message, recoverable: true } });

/** A virtual copy of the master in the simulated catalog, as Lightroom would hold it. */
export function addCopy(lr: LightroomSim, name: string): string {
  const uuid = `COPY-${lr.copies.size + 1}-${Math.random().toString(16).slice(2, 8)}`;
  lr.copies.set(uuid, { uuid, local_id: 200 + lr.copies.size, copy_name: name, settings: structuredClone(lr.settings) });
  return uuid;
}

export const copied = (lr: LightroomSim, uuid: string): FakeReply => ok({ uuid: lr.uuid, status: "copied", copy: { ...describePhoto(lr, uuid), identity_ok: true } });

export function installCompare(plugin: FakePlugin, lr: LightroomSim): void {
  plugin.handlers.set("copy_photo", (p) => copied(lr, addCopy(lr, String(p["copy_name"]))));
  const snapshot = plugin.handlers.get("create_snapshot")!;
  plugin.handlers.set("set_develop_settings", async (p, id) => {
    const u = String(p["photo_uuid"]);
    const s = lr.settingsOf(u);
    const snap = (await snapshot({ photo_uuid: u, name: p["snapshot_name"] }, id)) as { ok: true; payload: { snapshot_id: string } };
    for (const [k, v] of Object.entries(p["settings"] as Record<string, unknown>)) if (v !== REFUSED) s[k] = v;
    return ok({ uuid: u, status: "set", snapshot: { id: snap.payload.snapshot_id, name: p["snapshot_name"] }, read_back: luaize(s), ms: 5, ...(p["direct"] === true ? { direct: true } : {}) });
  });
  // DevelopTools.lua setApproved: another catalog refused; a value no longer the expected one answers changed_since, unwritten.
  plugin.handlers.set("set_approved_settings", async (p, id) => {
    if (p["expect_catalog"] !== CATALOG) return refusal("wrong_catalog", `the catalog open in Lightroom is ${CATALOG}, not ${String(p["expect_catalog"])}`);
    const now = lr.settingsOf(String(p["photo_uuid"]));
    const expect = p["expect"] as Record<string, unknown>;
    const changed = Object.keys(p["settings"] as object).filter((k) => !isDeepStrictEqual(luaize(now[k]), luaize(expect[k])));
    if (changed.length > 0) return ok({ uuid: p["photo_uuid"], status: "changed_since", changed_since: changed, read_back: luaize(now), ms: 5 });
    return plugin.handlers.get("set_develop_settings")!(p, id);
  });
  const apply = plugin.handlers.get("apply_settings")!;
  plugin.handlers.set("apply_settings", (p, id) => apply({ ...p, settings: Object.fromEntries(Object.entries(p["settings"] as Record<string, unknown>).filter(([, v]) => v !== REFUSED)) }, id));
  plugin.handlers.set("search_photos", () => {
    const photos = [lr.uuid, ...lr.copies.keys()].map((u) => ({ ...describePhoto(lr, u), filename: lr.filename }));
    return ok({ count: photos.length, photos });
  });
  plugin.handlers.set("remove_photos", (p) => {
    const uuids = p["photo_uuids"] as string[];
    const removed = uuids.filter((u) => lr.copies.delete(u));
    return ok({ status: "removed", source: "folders", removed, not_removed: [], missing: uuids.filter((u) => !removed.includes(u)) });
  });
}
