// lr_lock_photos (GitHub issue #403): photos locked against AI edits, in the "AI edits" field of the plugin's own metadata
// (plugin\LrC-AVG.lrplugin\Locks.lua), one photo per command, read before and after (library\write.ts writeEach). It only
// locks. Unlocking is the user's, in Lightroom's Metadata panel [stated: Jim, 2026-12-27, issue #403], so there is no
// argument for it and no command either. What a lock refuses is the plugin's to say (Locks.lua CHECKED, EXEMPT).

import { writeEach } from "../library/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { UNLOCK_STEPS } from "./errors.js";
import { run, sessionTools, type ToolContext, type ToolOutput } from "./tools-shared.js";

export type LockPhotosArgs = { uuids: string[] };

export function lockPhotos(ctx: ToolContext, args: LockPhotosArgs): Promise<ToolOutput> {
  return run(ctx, "lr_lock_photos", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    return sessions.whenIdle("lr_lock_photos", async () => {
      const out = await writeEach(
        args.uuids,
        (uuid) => ctx.deps.client.request("lock_photo", { photo_uuid: uuid }, { timeoutMs: WRITE_TIMEOUT_MS }),
        (r) => (r.after ? null : "Lightroom does not read the photo back as locked."),
        "lock",
        "LOCK_NOT_TAKEN",
      );
      const locked = out.photos.filter((p) => p.changed).length;
      const already = out.photos.length - locked;
      const json = {
        locked,
        already_locked: already,
        photos: out.photos.map(({ uuid, filename, before }) => ({ uuid, filename, was_locked: before })),
        failed: out.failed,
        note: `LrC-AVG's Develop, mask, sync, preset, snapshot, rotate and remove tools now refuse ${out.photos.length === 1 ? "this photo" : "these photos"}. Only the user can unlock: tell them so, with these steps. ${UNLOCK_STEPS}`,
      };
      return { json, log: { locked, already_locked: already, failed: out.failed.length } };
    });
  });
}
