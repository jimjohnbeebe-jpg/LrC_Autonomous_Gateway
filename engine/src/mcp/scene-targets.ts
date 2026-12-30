// What stands between a plan of lr_sync_scenes (GitHub issue #401) and writing one of its photos, on every call: the user can
// edit or reject a photo between two calls, and a call can be cut off in the middle of one.
//   * A photo not tried yet: left alone when it is edited or rejected by now, unless the plan was told to take those.
//   * A photo tried before (scene-plan-file.ts `attempts`): written again only when its settings are still what that attempt
//     found or left. When the engine stopped before the answer came and the photo has the look by now, it is done, except that a
//     shift not yet checked on a render (sync\hold-back.ts) still has to be: such a photo goes through once more.

import { createHash } from "node:crypto";
import { CATALOG_READ_TIMEOUT_MS, LR_EPOCH_SECONDS, MAX_PAGE, searchCriteria } from "../library/index.js";
import { differingFromStored, type CanonicalSettings, type SdkSettings } from "../params/index.js";
import { splitTransferable, type SyncRun } from "../sync/index.js";
import { UNANSWERED } from "../sync/target.js";
import { toToolError } from "./errors.js";
import { NOT_READ, type Attempt, type PlannedScene, type ScenePlan } from "./scene-plan-file.js";
import type { ToolContext } from "./tools-shared.js";

const dayOf = (seconds: number, days: number): string => new Date((seconds + LR_EPOCH_SECONDS + days * 86_400) * 1000).toISOString().slice(0, 10);

/** The photos that are edited, or rejected, now, of those taken on the days of `span` (capture times, first and last). */
export async function nowThat(ctx: ToolContext, span: readonly [number, number], is: { edited: true } | { flag: "reject" }): Promise<Set<string>> {
  // A day more on both sides: the time zone of a capture time is not known here.
  const criteria = searchCriteria({ ...is, start_date: dayOf(span[0], -1), end_date: dayOf(span[1], 1) });
  const out = new Set<string>();
  for (let offset = 0; ; ) {
    const r = await ctx.deps.client.request("search_photos", { criteria, offset, limit: MAX_PAGE }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    for (const p of r.photos) if (p.uuid !== undefined) out.add(p.uuid);
    offset += r.photos.length;
    if (r.photos.length === 0 || offset >= r.count) return out;
  }
}

export type Changed = { code: "EDITED_SINCE" | "REJECTED_SINCE" | typeof NOT_READ; reason: string };
const EDITED: Changed = { code: "EDITED_SINCE", reason: "This photo was edited after the plan was made, so it was left as it is. To give it the scene's look anyway, make a new plan with edited_photos \"replace\"." };
const REJECTED: Changed = { code: "REJECTED_SINCE", reason: "This photo was rejected after the plan was made, so it was left as it is." };
const UNREAD: Changed = { code: NOT_READ, reason: "This photo was tried before, and its settings could not be read now, so whether the user changed it since is not known. It was left as it is; retry_failed true looks again." };

/** Which photos of a scene the user has changed since the plan; read once per scene and call. */
export async function changedSince(ctx: ToolContext, plan: ScenePlan, s: PlannedScene, attempts: ReadonlyMap<string, Attempt>): Promise<(uuid: string) => Changed | null> {
  const edited = plan.skip_edited ? await nowThat(ctx, s.span, { edited: true }) : new Set<string>();
  const rejected = plan.skip_rejected ? await nowThat(ctx, s.span, { flag: "reject" }) : new Set<string>();
  // A photo tried before may count as edited by that attempt: `verdict` looks at its settings instead.
  return (uuid) => (rejected.has(uuid) ? REJECTED : edited.has(uuid) && !attempts.has(uuid) ? EDITED : null);
}

/** All the settings of a photo as one short text, whatever the order Lightroom names them in. */
export function fingerprint(settings: SdkSettings): string {
  const sorted = (_: string, v: unknown): unknown => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return createHash("sha256").update(JSON.stringify(settings, sorted)).digest("hex");
}

/** null: Lightroom could not read them. Throws when Lightroom does not answer at all, which is no word on this photo. */
export async function readRaw(ctx: ToolContext, uuid: string): Promise<SdkSettings | null> {
  return ctx.deps.client.request("get_settings", { photo_uuid: uuid }).then((r) => r.settings, (err: unknown) => {
    if (UNANSWERED.has(toToolError(err).code)) throw err;
    return null;
  });
}

/** What to do with a photo whose settings are `raw` now: write it, count it as done, or leave the user's change alone. */
export function verdict(attempt: Attempt | undefined, raw: SdkSettings | null, run: SyncRun): "write" | "done" | Changed {
  if (!attempt) return "write"; // settings that cannot be read stop the write itself, which says so
  if (raw === null) return UNREAD;
  const now = fingerprint(raw);
  if (now === attempt.was || now === attempt.is) return "write";
  if (attempt.ended || !holds(run, raw)) return EDITED;
  return unchecked(run, raw) ? "write" : "done";
}

/** The whole shift is still on: the call may have been cut off before the render that checks it. */
function unchecked(run: SyncRun, raw: SdkSettings): boolean {
  const [full, is] = [run.copied["exposure"], run.deps.map.fromSdk(raw).settings["exposure"]];
  return run.shifted !== undefined && typeof full === "number" && typeof is === "number" && Math.abs(full - is) < 0.005;
}

function holds(run: SyncRun, raw: SdkSettings): boolean {
  const view = run.deps.map.fromSdk(raw);
  const { writable } = splitTransferable(run.deps.map, run.copied, run.sourcePipeline, view);
  const same: CanonicalSettings = {};
  for (const name of Object.keys(writable)) if (view.settings[name] !== undefined) same[name] = view.settings[name];
  // Part of the shift was taken back (sync\hold-back.ts): still this plan's write.
  const [plain, full, is] = [run.shifted?.plain, writable["exposure"], same["exposure"]];
  if (plain !== undefined && typeof full === "number" && typeof is === "number" && is >= Math.min(plain, full) && is <= Math.max(plain, full)) same["exposure"] = full;
  return Object.keys(writable).length > 0 && differingFromStored(writable, same).length === 0;
}
