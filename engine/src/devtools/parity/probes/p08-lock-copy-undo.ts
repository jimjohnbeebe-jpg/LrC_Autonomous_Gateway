// P8 (issue #403): the lock will be a field of the plugin's own metadata. With an existing field standing in for it: does a
// new virtual copy inherit it, and can Undo take it off, written in a normal gate and in a private one? What Undo does to
// a lock the user sets in the Metadata panel needs a hand and is not measured here.

import type { ParityCheck } from "../check.js";
import { JPEG, spike } from "../lab.js";

const FIELD = "avgLook";

export const check: ParityCheck = {
  title: "whether a copy inherits a lock, and Undo removes one",
  issues: [403],
  run: async (kit) => {
    const [a, b] = await kit.photos([JPEG, JPEG]);
    const read = async (uuid: string): Promise<unknown> => (await spike(kit, "property", { photo_uuid: uuid, field: FIELD }))["value"] ?? null;
    for (const [photo, isPrivate, name] of [[a!, false, "normal gate"], [b!, true, "private gate"]] as const) {
      await kit.step(name, async () => {
        // An undoable step of ours below the lock, so that an Undo that passes the lock over has something else to undo.
        await kit.client.request("set_rating", { photo_uuid: photo.uuid, rating: 3 }, { timeoutMs: 60_000 });
        await spike(kit, "property", { photo_uuid: photo.uuid, field: FIELD, value: "locked", write: true, private: isPrivate });
        const set = await read(photo.uuid);
        const undo = await spike(kit, "undo");
        const after = await read(photo.uuid);
        const meta = await kit.call("lr_get_metadata", { uuids: [photo.uuid] });
        kit.finding(`${name}: Undo right after the lock`, { lock_before: set, lock_after: after, undo, rating_after: (meta["photos"] as Array<Record<string, unknown>> | undefined)?.[0]?.["rating"] });
        await spike(kit, "property", { photo_uuid: photo.uuid, field: FIELD, value: "locked", write: true, private: isPrivate });
        const copy = await kit.lab.copy(photo.uuid, "AVG lock copy");
        kit.finding(`${name}: a new virtual copy`, { photo: await read(photo.uuid), copy: await read(copy) });
        await spike(kit, "property", { photo_uuid: copy, field: FIELD, write: true, private: isPrivate });
        kit.finding(`${name}: after clearing the copy's`, { photo: await read(photo.uuid), copy: await read(copy) });
        return { checks: { "the lock was stored": set === "locked" }, detail: null };
      });
    }
  },
};
