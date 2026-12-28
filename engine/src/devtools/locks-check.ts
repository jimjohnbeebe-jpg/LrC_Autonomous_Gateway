// `npm run locks:check` (GitHub issue #403): the steps. Nothing in LrC-AVG can unlock a photo, so the check locks only a
// virtual copy it makes itself, and leaves that copy locked for the user's part (report, "Steps for Jim"):
//   (no flag)  makes the copy, or takes the one the last run left, locks it, tries the tools and the bare commands on it,
//              copies it, undoes a step;
//   --undo     after the user locked the copy in the Metadata panel as their last step: lr_undo_last_step must not unlock it;
//   --after    after the user chose Allowed: the copy can be edited again, and is removed.
// The test session asks for those two steps itself (parity\session\locks-403.ts).
// Report: docs\reports\phase11\PHOTO-LOCKS-403.md.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BridgeError, type CommandName, type CommandPayloads } from "../bridge/index.js";
import { callTool, type CheckRun } from "./check-kit.js";
import { step, type Json } from "./library-check.js";

const PROTECTED = "EDIT_PROTECTED";
const NAME = "AVG lock check";
const rows = (j: Json, key = "photos"): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
/** The code of a refused call, or of the one photo it was for. */
const codeOf = (j: Json): unknown => j["code"] ?? rows(j, "failed")[0]?.["code"];
const lastFile = (c: CheckRun): string => path.join(path.dirname(c.outDir), "last.json");

const metadata = async (c: Pick<CheckRun, "client">, uuid: string): Promise<Json> => (await c.client.request("get_metadata", { photo_uuid: uuid })) as Json;
const settingsOf = async (c: CheckRun, uuid: string): Promise<Json> => (await c.client.request("get_settings", { photo_uuid: uuid })).settings as Json;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** How long after the undo the settings are read once more: a change Lightroom makes late would show then [inference: the figure]. */
const LATE_MS = 3_000;

/** The settings that differ, each with both values; null: not there. The order of names in Lightroom's answer does not count. */
export function differences(before: Json, after: Json): Record<string, { before: unknown; after: unknown }> {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return Object.fromEntries(names.filter((n) => !isDeepStrictEqual(before[n], after[n])).map((n) => [n, { before: before[n] ?? null, after: after[n] ?? null }]));
}
const none = (d: object): boolean => Object.keys(d).length === 0;

/** A bare bridge command, as a tool that forgot to look would send it. */
function direct<N extends CommandName>(c: Pick<CheckRun, "client">, name: N, payload: CommandPayloads[N]): Promise<string> {
  return c.client.request(name, payload, { timeoutMs: 90_000 }).then(() => "written", (err: unknown) => (err instanceof BridgeError ? err.code : String(err)));
}

async function copyOf(c: CheckRun, uuid: string, name: string): Promise<{ uuid: string; answer: Json }> {
  const answer = await callTool(c.tools, "lr_create_virtual_copies", { uuids: [uuid], copy_name: name });
  const made = rows(answer)[0]?.["copy_uuid"];
  if (typeof made !== "string") throw new Error(`no virtual copy was made: ${JSON.stringify(answer)}`);
  return { uuid: made, answer };
}

async function refusals(c: CheckRun, uuid: string, snapshot_id: string): Promise<void> {
  await step(c, "the tools that edit, rotate or remove refuse it, and nothing changes", async () => {
    const before = await settingsOf(c, uuid);
    const tried: Record<string, Json> = {
      lr_set_develop_settings: { uuids: [uuid], settings: { Exposure2012: 0.33 } },
      lr_reset: { uuids: [uuid], confirm: true },
      lr_rotate_photos: { uuids: [uuid], direction: "left" },
      lr_create_snapshot: { uuid, name: "lock check refused" },
      lr_apply_snapshot: { uuid, snapshot_id, confirm: true },
      lr_delete_snapshot: { uuid, snapshot_id, confirm: true },
      lr_remove_photos: { uuids: [uuid], confirm: true },
    };
    const answers: Record<string, Json> = {};
    for (const [tool, args] of Object.entries(tried)) answers[tool] = await callTool(c.tools, tool, args);
    // in_develop: the copy can be outside the source Lightroom shows, where a plain select_photo selects nothing (DevelopSession.lua selectPhoto).
    await c.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 });
    answers["lr_begin_session"] = await callTool(c.tools, "lr_begin_session", { return_image: "none" });
    const checks = Object.fromEntries(Object.entries(answers).map(([tool, a]) => [tool, codeOf(a) === PROTECTED]));
    const changed = differences(before, await settingsOf(c, uuid));
    return { checks: { ...checks, "the settings are as before": none(changed) }, detail: { ...answers, changed } };
  });
  await step(c, "the plug-in refuses the bare commands too, and lets a put-back through", async () => {
    const got = {
      apply_snapshot: await direct(c, "apply_snapshot", { photo_uuid: uuid, snapshot_id, restore_view: true }),
      create_snapshot: await direct(c, "create_snapshot", { photo_uuid: uuid, name: "AVG lock check 2" }),
      remove_photos: await direct(c, "remove_photos", { photo_uuids: [uuid], confirm: true }),
      put_back: await direct(c, "apply_snapshot", { photo_uuid: uuid, snapshot_id, restore_view: true, put_back: true }),
    };
    const { put_back, ...refused } = got;
    return { checks: { refused: Object.values(refused).every((x) => x === "edit_protected"), "put back": put_back === "written" }, detail: got };
  });
}

/** The copy an earlier run left, in this catalog and with its snapshot; else null. A locked one can be removed by nobody but the user. */
async function keptCopy(c: CheckRun): Promise<{ uuid: string; locked: boolean; snapshot_id: string } | null> {
  const uuid = lastCopy(lastFile(c));
  if (uuid === null) return null;
  try {
    const read = await metadata(c, uuid);
    const snap = (await c.client.request("list_snapshots", { photo_uuid: uuid })).snapshots.find((s) => s.name === NAME);
    return snap ? { uuid, locked: read["edit_protected"] === true, snapshot_id: snap.id } : null;
  } catch (err) {
    if (err instanceof BridgeError && err.code === "unknown_photo") return null;
    throw err;
  }
}

export async function lockSteps(c: CheckRun, lateMs = LATE_MS): Promise<void> {
  const { tools, client } = c;
  const master = rows(await callTool(tools, "lr_search_photos", { limit: 50 })).find((p) => p["virtual_copy"] === false && p["edit_protected"] !== true)?.["uuid"];
  if (typeof master !== "string") throw new Error("this catalog has no unlocked photo: import one, then run this again. Nothing was written.");
  const kept = await keptCopy(c);
  const uuid = kept?.uuid ?? (await copyOf(c, master, NAME)).uuid;
  writeFileSync(lastFile(c), JSON.stringify({ uuid }));
  if (kept) c.say(`Using the copy "${NAME}" that an earlier run left.`);
  const snapshot_id = kept?.snapshot_id ?? (await client.request("create_snapshot", { photo_uuid: uuid, name: NAME }, { timeoutMs: 90_000 })).snapshot_id;
  // Lightroom's last step before the lock is an edit of this copy: what the undo below meets. A copy that is locked already
  // takes it as the engine's own put-back, the only edit the plug-in lets through.
  const contrast = Number((await settingsOf(c, uuid))["Contrast2012"]) === 7 ? 8 : 7;
  await client.request("apply_settings", { photo_uuid: uuid, settings: { Contrast2012: contrast }, history_name: "AVG lock check edit", ...(kept?.locked ? { put_back: true } : {}) }, { timeoutMs: 90_000 });
  const edited = await settingsOf(c, uuid);

  await step(c, "lr_lock_photos locks a copy, and the reading tools say so", async () => {
    const lock = await callTool(tools, "lr_lock_photos", { uuids: [uuid] });
    const again = await callTool(tools, "lr_lock_photos", { uuids: [uuid] });
    const [read, own] = [await callTool(tools, "lr_get_metadata", { uuids: [uuid] }), await callTool(tools, "lr_get_metadata", { uuids: [master] })];
    return {
      checks: { locked: lock[kept?.locked ? "already_locked" : "locked"] === 1, "locked already": again["already_locked"] === 1, lr_get_metadata: rows(read)[0]?.["edit_protected"] === true, "the original is not locked": rows(own)[0]?.["edit_protected"] !== true },
      detail: { reused_copy: kept !== null, was_locked: kept?.locked === true, lock, again },
    };
  });
  await step(c, "an undo of an edit under the lock is taken back", async () => {
    const before = await settingsOf(c, uuid);
    const undo = await direct(c, "undo_last_step", { confirm: true });
    const after = await settingsOf(c, uuid);
    await pause(lateMs);
    // Three looks, so that a difference says when it came: before the undo (Lightroom finishing the edit), by it, or later.
    const changed = { before_the_undo: differences(edited, before), by_the_undo: differences(before, after), after_it: differences(after, await settingsOf(c, uuid)) };
    return {
      checks: { refused: undo === "edit_protected", "the edit stands": none(changed.by_the_undo) && none(changed.after_it), "still locked": (await metadata(c, uuid))["edit_protected"] === true },
      detail: { undo, changed },
    };
  });
  await refusals(c, uuid, snapshot_id);

  await step(c, "a copy of the locked copy is not locked, and can be removed", async () => {
    const copy = await copyOf(c, uuid, "AVG lock check copy");
    const read = await metadata(c, copy.uuid);
    const written = await direct(c, "create_snapshot", { photo_uuid: copy.uuid, name: "AVG lock check" });
    const removed = await callTool(tools, "lr_remove_photos", { uuids: [copy.uuid], confirm: true });
    return {
      checks: { "not locked": read["edit_protected"] !== true, "takes a write": written === "written", removed: removed["status"] === "removed", "the answer says so": String(rows(copy.answer)[0]?.["copy_note"]).includes("not locked"), "its source is still locked": (await metadata(c, uuid))["edit_protected"] === true },
      detail: { copy: copy.answer, written, removed },
    };
  });
  await step(c, "ratings still work on it, and undoing one leaves the lock", async () => {
    const was = Number((await metadata(c, uuid))["rating"] ?? 0);
    const rate = await callTool(tools, "lr_set_rating", { uuids: [uuid], rating: was === 3 ? 2 : 3 });
    const undo = await callTool(tools, "lr_undo_last_step", { confirm: true });
    const now = await metadata(c, uuid);
    if (Number(now["rating"] ?? 0) !== was) await callTool(tools, "lr_set_rating", { uuids: [uuid], rating: was });
    return { checks: { rated: rows(rate).length === 1, undone: undo["undone"] === true, "still locked": now["edit_protected"] === true }, detail: { was, rate, undo, rating_after: now["rating"] ?? 0 } };
  });
  c.say('The copy named "AVG lock check" stays, locked: only the user can unlock it. The next step is theirs (PHOTO-LOCKS-403.md, "Steps for Jim").');
}

/** The locked copy of the last `locks:check`, or null. */
export function lastCopy(file: string): string | null {
  return existsSync(file) ? String((JSON.parse(readFileSync(file, "utf8")) as Json)["uuid"]) : null;
}

type Live = Pick<CheckRun, "client" | "tools">;
type RunStep = (name: string, fn: () => Promise<{ checks: Record<string, boolean>; detail: unknown }>) => Promise<void>;

/** The user locked the copy in the Metadata panel as their last step. */
export async function undoSteps(c: Live, uuid: string, run: RunStep): Promise<void> {
  await run("an undo does not take off a lock the user set in the panel", async () => {
    const before = (await metadata(c, uuid))["edit_protected"] === true;
    const undo = await callTool(c.tools, "lr_undo_last_step", { confirm: true });
    return { checks: { "locked by the user": before, "still locked": (await metadata(c, uuid))["edit_protected"] === true }, detail: undo };
  });
}

/** The user chose Allowed in the panel. */
export async function afterSteps(c: Live, uuid: string, run: RunStep): Promise<void> {
  await run("after the user chose Allowed, the copy can be edited and removed", async () => {
    const read = await metadata(c, uuid);
    const written = await direct(c, "create_snapshot", { photo_uuid: uuid, name: "AVG lock check after" });
    const removed = await callTool(c.tools, "lr_remove_photos", { uuids: [uuid], confirm: true });
    return { checks: { "not locked": read["edit_protected"] !== true, "takes a write": written === "written", removed: removed["status"] === "removed" }, detail: { written, removed } };
  });
}

/** `--undo` and `--after`: the same steps on the copy the last run left. */
export const onLastCopy = (steps: typeof undoSteps) => async (c: CheckRun): Promise<void> => {
  const uuid = lastCopy(lastFile(c));
  if (uuid === null) throw new Error("run npm run locks:check first: no locked copy is known. Nothing was written.");
  await steps(c, uuid, (name, fn) => step(c, name, fn));
};
