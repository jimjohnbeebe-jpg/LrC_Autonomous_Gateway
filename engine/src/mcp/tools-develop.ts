// The Develop parity tools that drive LrDevelopController (issue #214; plugin DevelopTools.lua): lr_apply_auto,
// lr_reset, lr_set_process_version and lr_set_develop_settings (decision D1 of epic #207), and lr_undo_last_step (D2).
// As lr_apply_denoise (tools-denoise.ts): only between sessions
// (SessionManager.whenIdle), one plugin command per photo named by uuid, within the call budget (`not_yet`), each
// changed photo snapshotted first. On top: a photo a stopped engine's session left open is refused (SESSION_LEFT_OPEN,
// session\left-open.ts), and each photo's settings are read before the command so the result names what changed.

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { BridgeError } from "../bridge/index.js";
import { CALL_BUDGET_MS } from "../library/index.js";
import { updateAiOnPhoto } from "../session/index.js";
import { AS_SHOT_WHITE_BALANCE, CUSTOM_WHITE_BALANCE_PARAMS, ParamError, RESET_UNNAMED_KEYS, aiCorrectionIds, differingSettings, greyNotTakenHint, resetKept, resetPlain, sdkPassthrough, tableInfo, WHITE_BALANCE_KEY, withProfileFor, writeContext, type ParamMap, type SdkSettings } from "../params/index.js";
import { WRITE_TIMEOUT_MS } from "../sync/target.js";
import { aiStatusOf, judgeByStatus, pairEdits } from "./ai-status.js";
import { ToolError, requireSettings, splitLocked, type LightroomVersions } from "./errors.js";
import { withHeldView } from "./held-view.js";
import { eachInBudget, type Budget } from "./tools-files.js";
import { needPlugin, run, sessionTools, type LastWrite, type ToolContext, type ToolOutput } from "./tools-shared.js";

/** The plugin with the issue #214 commands (DevelopTools.lua, Snapshots.lua, Copies.lua). */
export const DEVELOP_PLUGIN = "1.5.0";
/** The plugin with the issue #217 mask commands (MaskClean.lua delete_empty_masks). */
export const MASK_PARITY_PLUGIN = "1.6.0";
/** The plugin with the commands of decisions D1-D3 (DevelopTools.lua set_develop_settings, undo_last_step; Remove.lua). */
export const DECISIONS_PLUGIN = "1.7.0";

export type ApplyAutoArgs = { uuids: string[]; tone?: boolean | undefined; white_balance?: boolean | undefined };
export type ResetArgs = { uuids: string[]; confirm: true };
export type DeleteEmptyMasksArgs = { uuids: string[] };
export type ProcessVersionArgs = { uuids: string[]; version: number; confirm: true };
export type SetDevelopSettingsArgs = { uuids: string[]; settings: Record<string, number | boolean | number[]> };
export type UndoArgs = { confirm: true };

export type Changes = { names: "canonical" | "sdk"; changed: Record<string, { before: unknown; after: unknown }>; masks?: { before: number; after: number } };

/**
 * What differs between two getDevelopSettings() tables: by canonical name (and the mask count), or by SDK key when
 * the map refuses to read one of them (a legacy process version, an unknown pipeline: params\map.ts fromSdk).
 * `sdkKeys` are compared by SDK key too: keys no canonical name reads (lr_set_develop_settings's `raw`).
 */
export function settingChanges(map: ParamMap, before: SdkSettings, after: SdkSettings, sdkKeys: readonly string[] = []): Changes {
  try {
    const [b, a] = [map.fromSdk(before), map.fromSdk(after)];
    // Numbers Lightroom writes out for a white balance that was "As Shot" and still is are no change of the photo (issue #373).
    const asShot = [before, after].every((s) => s[WHITE_BALANCE_KEY] === AS_SHOT_WHITE_BALANCE);
    const pick = (s: SdkSettings): SdkSettings => Object.fromEntries(sdkKeys.map((k) => [k, s[k]]));
    const diff = (x: SdkSettings, y: SdkSettings) => differingSettings(x, y).map((k) => [k, { before: x[k] ?? null, after: y[k] ?? null }]);
    const changed = Object.fromEntries([...diff(b.settings, a.settings), ...diff(pick(before), pick(after))]);
    if (asShot) for (const k of CUSTOM_WHITE_BALANCE_PARAMS) if (!(k in b.settings)) delete changed[k];
    const masks = b.masks.fingerprint === a.masks.fingerprint ? {} : { masks: { before: b.masks.count, after: a.masks.count } };
    return { names: "canonical", changed, ...masks };
  } catch (err) {
    if (!(err instanceof ParamError)) throw err;
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !isDeepStrictEqual(before[k], after[k])).sort();
    return { names: "sdk", changed: Object.fromEntries(keys.map((k) => [k, { before: before[k] ?? null, after: after[k] ?? null }])) };
  }
}

/** The session a stopped engine left open on this photo (master or Variants copy), if any. */
export function leftOpenOn(ctx: ToolContext, uuid: string): { session_id: string; snapshot: { name: string; id: string } } | null {
  const left = ctx.sessions?.leftOpen().find(({ log }) => log.target.uuid === uuid || log.variants.some((v) => v.uuid === uuid));
  return left ? { session_id: left.log.session_id, snapshot: left.log.snapshot } : null;
}

export const leftOpenReason = (sessionId: string): string =>
  `session ${sessionId} was left open on this photo by an engine that stopped; end it with lr_end_session first (lr_get_active_photo_context lists it)`;

/** `compare`: SDK keys `changed` names as well (settingChanges `sdkKeys`). `decoded`: decoded parts of the settings that no canonical name reads, by name; those that differ go into `changed` too. */
export type Answer = { uuid: string; status: string; reason?: string | undefined; snapshot?: { id: string; name: string } | undefined; read_back: SdkSettings; ms: number; compare?: string[] | undefined; decoded?: Changes["changed"] | undefined } & Record<string, unknown>;
type Outcome = Record<string, unknown> & { uuid: string; status: string };

/** Each photo in the budget: refused when a session was left open on it, else its settings read, `send`, and what changed. */
async function eachPhoto(ctx: ToolContext, uuids: string[], budget: Budget, send: (uuid: string, before: SdkSettings) => Promise<Answer>) {
  const photos: Outcome[] = [];
  const { failed: refused, left } = await eachInBudget(uuids, budget, () => photos, async (uuid) => {
    const open = leftOpenOn(ctx, uuid);
    if (open) return void photos.push({ uuid, status: "refused", code: "SESSION_LEFT_OPEN", reason: leftOpenReason(open.session_id) });
    const before = (await ctx.deps.client.request("get_settings", { photo_uuid: uuid })).settings;
    ctx.deps.allowQuiet?.();
    try {
      const { read_back, compare, decoded, ...answer } = await send(uuid, before);
      // Lightroom fills in a new photo's white balance when Develop opens it, which is no change of ours [handle: docs\reports\phase11\AI-PANELS-356.md "Observed"].
      const wrote = answer.snapshot !== undefined || !["skipped", "unchanged"].includes(answer.status);
      const changes = settingChanges(ctx.deps.map, wrote ? before : read_back, read_back, compare);
      for (const [name, p] of Object.entries(decoded ?? {})) if (!isDeepStrictEqual(p.before, p.after)) changes.changed[name] = p;
      photos.push({ ...answer, ...changes });
    } finally {
      ctx.deps.allowQuiet?.();
    }
  });
  const { failed, locked, json: lockedList, edit_protected } = splitLocked(refused);
  const counts: Record<string, number> = {};
  if (locked > 0) counts["locked"] = locked;
  if (edit_protected > 0) counts["edit_protected"] = edit_protected; // issue #403: in `failed` too, which names the photo and the way to unlock it
  for (const p of photos) counts[p.status] = (counts[p.status] ?? 0) + 1;
  if (failed.length > 0) counts["failed"] = (counts["failed"] ?? 0) + failed.length;
  return {
    photos,
    counts,
    failed: failed.map((f) => ({ uuid: f.item, code: f.code, message: f.message })),
    ...lockedList,
    ...(left.length > 0 ? { not_yet: left, next: `Time is up for this call: call again with uuids = not_yet (${left.length} photos) and the same other arguments.` } : {}),
  };
}

/** What `undo` says when no photo got a snapshot, e.g. a locked one (Gemini's library run, docs\reports\phase11\QA-1.11.0.md). */
export const NOTHING_TO_UNDO = "No photo was changed, so there is nothing to undo.";
const undoHint = (name: string): string =>
  `Each photo changed has the snapshot "${name}" from just before (Develop, Snapshots panel; or lr_apply_snapshot with its id), which puts it back. Lightroom's History panel also has the step.`;

/** Every photo of the call failed (`edit_protected` ones are in `failed` too): its log line then says ok false, though the call itself answered. */
const allFailed = (out: { counts: Record<string, number>; not_yet?: string[] }): boolean =>
  (out.counts["failed"] ?? 0) > 0 && Object.entries(out.counts).every(([k, n]) => ["failed", "edit_protected"].includes(k) || n === 0) && !out.not_yet?.length;

export type Send = (uuid: string, before: SdkSettings, snapshotName: string) => Promise<Answer>;
const DRIVES = { plugin: DEVELOP_PLUGIN, why: "it drives the Develop module photo by photo" };

/** One Develop write on each photo in turn, for this file and tools-mask-batch.ts: between sessions only, left-open photos refused, the budget kept. */
export async function developTool(ctx: ToolContext, tool: string, args: unknown, uuids: string[], prefix: string, budget: Budget, send: Send, need = DRIVES): Promise<ToolOutput> {
  return run(ctx, tool, args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, tool, need.plugin, need.why);
    const snapshotName = `AVG ${prefix} ${randomUUID().slice(0, 6)}`;
    return sessions.whenIdle(tool, () => withHeldView(ctx, async () => {
      const out = await eachPhoto(ctx, uuids, budget, (uuid, before) => send(uuid, before, snapshotName));
      return { json: { ...out, undo: out.photos.some((p) => p.snapshot !== undefined) ? undoHint(snapshotName) : NOTHING_TO_UNDO }, log: { ...(allFailed(out) ? { ok: false } : {}), snapshot_name: snapshotName, counts: out.counts, not_yet: out.not_yet?.length ?? 0 } };
    }));
  });
}

export const realBudget = (): Budget => ({ now: () => performance.now(), ms: CALL_BUDGET_MS });
export const timeout = { timeoutMs: WRITE_TIMEOUT_MS };

export function applyAuto(ctx: ToolContext, args: ApplyAutoArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const [tone, wb] = [args.tone === true, args.white_balance === true];
  return developTool(ctx, "lr_apply_auto", args, args.uuids, "pre-auto", budget, (uuid, _before, name) =>
    ctx.deps.client.request("apply_auto", { photo_uuid: uuid, tone, white_balance: wb, snapshot_name: name }, timeout),
  );
}

/**
 * What a Reset that raised nothing did, from the settings before and after, so one that did nothing is not called
 * "reset" [upstream claim: Automaat 9a658e6, PR #545]. Whether anything changed is read from all SDK keys: the crop
 * and Transform have no canonical name. A photo's own defaults (raw defaults, an in-camera crop) keep their values in
 * a working Reset too, so `kept` is a note, not a failure; masks are no default, so masks left are one [inference].
 */
function resetOutcome(before: SdkSettings, after: SdkSettings): { status: string; reason?: string; kept?: string[] } {
  const { settings: kept, masks } = resetKept(before, after);
  if (masks > 0) return { status: "failed", kept: [...kept, "masks"], reason: `Lightroom did not reset the photo: ${masks} mask(s) are still there${kept.length > 0 ? `, and ${kept.join(", ")} as before` : ""}` };
  const note = kept.length > 0 ? { kept, reason: `Still as before the Reset: ${kept.join(", ")}. Either these are this photo's own defaults (raw defaults, an in-camera crop), or Lightroom ignored the Reset for them; the user can tell in Develop` } : {};
  if (differingSettings(before, after).length > 0) return { status: "reset", ...note };
  return { status: "unchanged", reason: "The Reset changed nothing: the crop, Transform, tone sliders and masks were already at their defaults. White balance, colour, curves, Detail and effects are not checked: if the photo has such edits, Lightroom ignored the Reset", ...note };
}

export function resetDevelop(ctx: ToolContext, args: ResetArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  return developTool(ctx, "lr_reset", args, args.uuids, "pre-reset", budget, async (uuid, before, name) => {
    const r = await ctx.deps.client.request("reset_develop", { photo_uuid: uuid, confirm: true, snapshot_name: name, plain: resetPlain(before) }, timeout);
    if (r.status !== "reset" && r.status !== "unchanged") return r;
    const out = { ...r, ...resetOutcome(before, r.read_back), compare: [...RESET_UNNAMED_KEYS] };
    if (r.status !== "unchanged" || !r.snapshot || differingSettings(before, r.read_back).length > 0) return out;
    // Nothing changed, so the snapshot holds nothing to go back to; one that cannot be deleted stays and is named.
    const gone = await ctx.deps.client.request("delete_snapshot", { photo_uuid: uuid, snapshot_id: r.snapshot.id, put_back: true }, timeout).then(() => true, () => false);
    return gone ? { ...out, snapshot: undefined } : out;
  });
}

export function setProcessVersion(ctx: ToolContext, args: ProcessVersionArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const version = `Version ${args.version}`;
  return developTool(ctx, "lr_set_process_version", args, args.uuids, "pre-process-version", budget, (uuid, before, name) =>
    ctx.deps.client.request("set_process_version", { photo_uuid: uuid, version, masked: tableInfo(before).count > 0, confirm: true, snapshot_name: name }, timeout),
  );
}

/**
 * sdkPassthrough for a photo with the settings `now`, with the profile a black and white switch needs (issue #332), and with
 * an unknown key's hint pointing at the SDK keys (a canonical name's own key), not at the names toToolError gives. */
export function passthrough(map: ParamMap, settings: Readonly<Record<string, unknown>>, now: SdkSettings, lightroom: LightroomVersions): ReturnType<typeof sdkPassthrough> {
  const view = map.fromSdk(now); // a legacy or unknown process version is refused here
  requireSettings(Object.keys(settings), now, lightroom); // issue #348: SDK keys on both sides
  try {
    const out = sdkPassthrough(map, settings, writeContext(view));
    return { ...out, sdk: withProfileFor(map.cameraProfiles(), out.sdk, now, view.pipeline) };
  } catch (err) {
    if (!(err instanceof ParamError) || err.code !== "unknown_parameter") throw err;
    const key = err.parameter === null ? undefined : map.sdkKey(err.parameter, view.pipeline);
    throw new ToolError("UNKNOWN_PARAMETER", `${err.message}${key ? `; its key here is ${key}` : ""}; nothing was written to the photo. lr_get_metadata with raw: true lists its keys.`, false, { parameter: err.parameter });
  }
}

/**
 * Decision D1 of epic #207 (issue #214): Develop settings by Lightroom's SDK key, validated against the pinned dump
 * (params\sdk-passthrough.ts), written as one named History step (DevelopTools.lua setSettings), on the photo
 * active in Develop when a value's range is not known, snapshot first. A key Lightroom did not take as written puts the photo back from that snapshot
 * (`status` not_taken), as a session undoes a pass Lightroom took only in part (session\guardrail.ts undoRefused).
 */
export function setDevelopSettings(ctx: ToolContext, args: SetDevelopSettingsArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  return writeDevelop(ctx, args, args.uuids, () => args.settings, budget);
}

/** What the user approved (tools-develop-review.ts): the catalog of the dry run and, per photo, the values it read. */
export type Approval = {
  catalog: string;
  before: (uuid: string) => SdkSettings;
  /** The names of settings no longer as approved, from the photo's settings now and the table to write. */
  since: (uuid: string, before: SdkSettings, sdk: SdkSettings) => string[];
};
const changedSince = (keys: string[]) => ({ status: "changed_since", changed_since: keys, reason: `${keys.join(", ")} changed since the dry run, so nothing was written to this photo` });

/**
 * setDevelopSettings with each photo's own settings (tools-develop-review.ts). With `approval`, a photo changed since the
 * dry run is skipped: seen here before anything is sent, and once more by the plugin right at the write (setApproved).
 */
export function writeDevelop(
  ctx: ToolContext,
  args: unknown,
  uuids: string[],
  settingsOf: (uuid: string) => SetDevelopSettingsArgs["settings"],
  budget: Budget,
  approval?: Approval,
): Promise<ToolOutput> {
  const { client, map } = ctx.deps;
  const need = { plugin: DECISIONS_PLUGIN, why: "it has the set_develop_settings command" };
  return developTool(ctx, "lr_set_develop_settings", args, uuids, "pre-set", budget, async (uuid, before, name) => {
    const { sdk, unranged, raw } = passthrough(map, settingsOf(uuid), before, client.hello()); // refused here, nothing is sent
    const changed = approval?.since(uuid, before, sdk) ?? [];
    if (changed.length > 0) return { uuid, ...changedSince(changed), read_back: before, ms: 0 };
    const history_name = `AVG set develop settings ${name.slice(-6)}`;
    // Lightroom checks a value only on the photo open in Develop, so one whose range is not known still goes there (issue #394).
    const direct = unranged.length === 0;
    const write = { photo_uuid: uuid, settings: sdk, history_name, snapshot_name: name, direct };
    const r = approval
      ? await client.request("set_approved_settings", { ...write, expect: approval.before(uuid), expect_catalog: approval.catalog }, timeout)
      : await client.request("set_develop_settings", write, timeout);
    // What differs from `before` then is the user's own edit, not this call's.
    if (r.status === "changed_since") return { uuid, ...changedSince(r.changed_since ?? []), snapshot: r.snapshot, read_back: before, ms: r.ms };
    const extra = { history_name, compare: raw, ...(unranged.length > 0 ? { unranged } : {}) };
    const not_taken = r.status === "set" ? map.verifyReadback(sdk, r.read_back) : [];
    ctx.lastWrite = not_taken.length === 0 && r.status === "set" ? { uuid, before, after: r.read_back, compare: raw, snapshot: r.snapshot } : null;
    if (not_taken.length === 0 || !r.snapshot) return { ...r, ...extra };
    const keys = not_taken.map((m) => m.sdk_key);
    const why = `Lightroom did not take ${keys.join(", ")} as written`;
    let back;
    try {
      back = await client.request("apply_snapshot", { photo_uuid: uuid, snapshot_id: r.snapshot.id, restore_view: true, put_back: true }, timeout);
    } catch (err) {
      // Issue #350: a lock that began after the write. The photo was written to, so it is not listed as `locked`.
      if (!(err instanceof BridgeError) || err.code !== "photo_locked") throw err;
      return { ...r, ...extra, status: "not_taken", not_taken, reason: `${why}, and putting the photo back was refused (${err.message}): lr_apply_snapshot with id ${r.snapshot.id} puts it back` };
    }
    return { ...r, ...extra, status: "not_taken", not_taken, reason: `${why}, so the photo was put back from the snapshot${greyNotTakenHint(before, sdk, keys)}`, read_back: back.read_back };
  }, need);
}

/** `last` while its photo is still in the catalog, else null, so the undo is the plain one (a photo removed by hand since the write). */
async function stillThere(ctx: ToolContext, last: LastWrite | null): Promise<LastWrite | null> {
  if (!last) return null;
  try {
    await ctx.deps.client.request("get_settings", { photo_uuid: last.uuid });
    return last;
  } catch (err) {
    if (err instanceof BridgeError && err.code === "unknown_photo") return null;
    throw err;
  }
}

/** Whether `last` is undone: the photo read again and compared with its settings before the write (settingChanges). */
async function checkUndone(ctx: ToolContext, last: LastWrite): Promise<Record<string, unknown>> {
  const now = (await ctx.deps.client.request("get_settings", { photo_uuid: last.uuid })).settings;
  const { changed } = settingChanges(ctx.deps.map, last.before, now, last.compare);
  const still = Object.keys(changed);
  if (still.length === 0) return { last_write: { uuid: last.uuid, reverted: true } };
  const put = last.snapshot ? ` The snapshot "${last.snapshot.name}" (lr_apply_snapshot with id ${last.snapshot.id}) puts it back.` : "";
  return {
    last_write: { uuid: last.uuid, reverted: false, still_changed: changed, ...(last.snapshot ? { snapshot: last.snapshot } : {}) },
    warning: `The undo did not revert this engine's last lr_set_develop_settings write on ${last.uuid}: ${still.join(", ")} still differ.${put}`,
  };
}

/** The way back inside an open edit, for the refusal of an undo there. */
const IN_THE_EDIT = " To go back inside the open edit, without ending it: lr_step with from_passes puts sliders back as an earlier pass left them, lr_edit_mask or lr_delete_mask changes a mask back; each is a pass.";

/**
 * Decision D2 of epic #207 (issue #214). Refused while any session is open or left open. After this engine's
 * lr_set_develop_settings write the photo is put back from that write's "AVG pre-set" snapshot and read back
 * (`last_write`, `via` "snapshot"): Edit > Undo left the write in place twice, in the view the write had put back and
 * with the photo active [handle: docs\reports\phase11\DEVELOP-CATALOG-D123\run1\ step "copy A after the undo";
 * %TEMP%\LrC-AVG\develop-catalog-check\develop_catalog_check_2026-10-29T02-49-24-274Z.json] [stated: Jim, 2026-10-29,
 * "Go with recommendations"]. Otherwise Lightroom's Edit > Undo, once (DevelopTools.lua undoLastStep), whoever made the step.
 */
export function undoLastStep(ctx: ToolContext, args: UndoArgs): Promise<ToolOutput> {
  return run(ctx, "lr_undo_last_step", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    needPlugin(ctx, "lr_undo_last_step", DECISIONS_PLUGIN, "it has the undo_last_step command");
    const [left] = sessions.leftOpen();
    if (left) throw new ToolError("SESSION_LEFT_OPEN", `Nothing was undone: session ${left.log.session_id} was left open by an engine that stopped, and Lightroom's undo could reach its steps; end it with lr_end_session first.`, false, { session_id: left.log.session_id });
    return sessions.whenIdle("lr_undo_last_step", () => withHeldView(ctx, async () => {
      const last = await stillThere(ctx, ctx.lastWrite);
      // Forgotten only once something was done with it, so an undo Lightroom refused (a locked photo, issue #350) can
      // be called again and does not fall through to the plain Edit > Undo.
      ctx.lastWrite = last;
      if (last?.snapshot) {
        // The snapshot puts back the whole photo: refused when it changed since the write, so a later edit is not lost.
        const now = (await ctx.deps.client.request("get_settings", { photo_uuid: last.uuid })).settings;
        const since = Object.keys(settingChanges(ctx.deps.map, last.after, now, last.compare).changed);
        if (since.length > 0) {
          ctx.lastWrite = null;
          const reason = `Nothing was undone: ${last.uuid} changed after this engine's last lr_set_develop_settings write (${since.join(", ")}), and its snapshot "${last.snapshot.name}" would undo those edits too. lr_apply_snapshot with id ${last.snapshot.id} puts it back anyway; Lightroom's History panel has each step.`;
          return { json: { undone: false, via: "snapshot", changed_since: since, reason }, log: { undone: false, via: "snapshot", changed_since: since } };
        }
        await ctx.deps.client.request("apply_snapshot", { photo_uuid: last.uuid, snapshot_id: last.snapshot.id, restore_view: true }, timeout);
        ctx.lastWrite = null;
        ctx.lastUndo = { via: "snapshot", uuid: last.uuid, name: last.snapshot.name };
        const checked = await checkUndone(ctx, last);
        const note = `The photo was put back from the snapshot "${last.snapshot.name}" taken just before this engine's last lr_set_develop_settings write; Lightroom's History panel has the step.`;
        return { json: { undone: true, via: "snapshot", note, ...checked }, log: { undone: true, via: "snapshot", ...checked } };
      }
      const r = await ctx.deps.client.request("undo_last_step", { confirm: true, ...(last ? { photo_uuid: last.uuid } : {}) }, timeout);
      ctx.lastWrite = null;
      ctx.lastUndo = r.undone ? { via: "undo", uuid: last?.uuid } : null;
      // Edit > Redo bringing the step back is [inference] from LrUndo.redo, "Redoes the last undone history state"
      // [handle: API Reference\modules\LrUndo.html].
      const note = r.undone
        ? "Lightroom undid its last step, whoever made it (Edit > Undo); lr_redo_last_step, or Edit > Redo in Lightroom, brings it back."
        : "Lightroom had nothing to undo; nothing changed.";
      const checked = r.undone && last ? await checkUndone(ctx, last) : {};
      return { json: { ...r, note, ...checked }, log: { ...r, ...checked } };
    }), IN_THE_EDIT);
  });
}

/**
 * Issue #378: Lightroom's Edit > Redo, once (DevelopTools.lua redoLastStep), refused as the undo is. An undo that put the photo
 * back from a snapshot is a new History step, not an undo of Lightroom's, so there is nothing of it to redo: when Lightroom has no step to redo, the answer says so.
 */
export function redoLastStep(ctx: ToolContext, args: UndoArgs): Promise<ToolOutput> {
  return run(ctx, "lr_redo_last_step", args, async () => {
    const sessions = sessionTools(ctx);
    await ctx.deps.ensureBridge();
    const [left] = sessions.leftOpen();
    if (left) throw new ToolError("SESSION_LEFT_OPEN", `Nothing was redone: session ${left.log.session_id} was left open by an engine that stopped, and Lightroom's redo could reach its steps; end it with lr_end_session first.`, false, { session_id: left.log.session_id });
    return sessions.whenIdle("lr_redo_last_step", () => withHeldView(ctx, async () => {
      const last = ctx.lastUndo;
      const r = await ctx.deps.client.request("redo_last_step", { confirm: true, ...(last?.via === "undo" && last.uuid ? { photo_uuid: last.uuid } : {}) }, timeout);
      // Asked first: the user may have made and undone a step in Lightroom since (Greptile, PR #439).
      if (!r.redone && last?.via === "snapshot") {
        const reason = `Nothing was redone: the last undo put ${last.uuid} back from the snapshot "${last.name}", which Edit > Redo does not take back. Make the change again, or click its step in Lightroom's History panel.`;
        return { json: { ...r, via: "snapshot", reason }, log: { ...r, via: "snapshot" } };
      }
      const note = r.redone ? "Lightroom redid the last step undone, whoever undid it (Edit > Redo)." : "Lightroom had nothing to redo; nothing changed. A change made after an undo ends what can be redone.";
      return { json: { ...r, note }, log: { ...r } };
    }));
  });
}

/** Issue #217 row 1: Lightroom's catalog:deleteAllEmptyMasks on each photo (MaskClean.lua); each photo's `masks` gives the count before and after. */
export function deleteEmptyMasks(ctx: ToolContext, args: DeleteEmptyMasksArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const need = { plugin: MASK_PARITY_PLUGIN, why: "it has the delete_empty_masks command" };
  return developTool(ctx, "lr_delete_empty_masks", args, args.uuids, "pre-empty-masks", budget, (uuid, _before, name) =>
    ctx.deps.client.request("delete_empty_masks", { photo_uuid: uuid, snapshot_name: name }, timeout), need);
}

export type UpdateAiArgs = { uuids: string[] };

/** No photo is started with less of the call budget left than this: a normal one needs two probes and the settle time [inference]. */
const AI_PHOTO_MS = 15_000;

/**
 * Issue #309: Lightroom recomputes each photo's AI edits (session\ai-photo.ts), snapshot first. Every photo named is
 * updated; only the AI masks of the stored table can be seen and waited for. No put-back: there is no value to
 * compare, and nothing may be written under a computation still running (D16).
 */
export function updateAiSettings(ctx: ToolContext, args: UpdateAiArgs, budget: Budget = realBudget()): Promise<ToolOutput> {
  const start = budget.now();
  const timeUp = () => budget.now() - start >= budget.ms;
  const need = { plugin: "0.16.0", why: "its AI update guards the photo while it computes" };
  const starts: Budget = { now: budget.now, ms: budget.ms - AI_PHOTO_MS };
  return developTool(ctx, "lr_update_ai_settings", args, args.uuids, "pre-ai-update", starts, async (uuid, before, name) => {
    const t0 = performance.now();
    const answer = (status: string, read_back: SdkSettings, extra: { reason?: string | undefined; snapshot?: { id: string; name: string } } = {}): Answer => ({ uuid, status, read_back, ms: Math.round(performance.now() - t0), ...extra });
    const ids = aiCorrectionIds(before);
    const was = await aiStatusOf(ctx.deps.client, uuid);
    let snapshot: { id: string; name: string };
    try {
      snapshot = { id: (await ctx.deps.client.request("create_snapshot", { photo_uuid: uuid, name })).snapshot_id, name };
    } catch (err) {
      // An earlier update of this photo is still running or computing: the plugin refuses every write to it.
      if (err instanceof BridgeError && err.code === "ai_compute_pending") return answer("pending", before, { reason: "Lightroom is still computing an AI update on this photo; nothing was written" });
      throw err;
    }
    const r = await updateAiOnPhoto(ctx, uuid, before, ids, timeUp);
    const now = await aiStatusOf(ctx.deps.client, uuid);
    const ai_edits = pairEdits(was?.edits, now?.edits);
    // Without an AI mask nothing was read to compare ("sent"): Lightroom's own list decides then, where it gives one.
    const said = r.status === "sent" ? judgeByStatus(was, now) : null;
    return { ...answer(r.status, r.sdk ?? before, { reason: r.reason, snapshot }), ...said, ...(ai_edits.length > 0 ? { ai_edits } : {}) };
  }, need);
}
