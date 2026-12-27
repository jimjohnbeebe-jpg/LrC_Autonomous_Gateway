// `npm run aistatus:check` (GitHub issue #350): what Lightroom says of a photo's lock and AI edits (bridge command
// ai_status) while idle and while it works, against what the plugin's own guard (Pending.lua) answers to a write. Two
// photos: `masked` gets a sky mask, `denoised` AI Denoise; then lr_update_ai_settings on both. While each of these
// runs, ai_status is polled every 0.2 s and a write (a snapshot) is tried every second. A step fails unless its tool did
// the work and ai_status could say what it saw. The steps ask nothing and write
// only to photos this run imported. Report: docs\reports\phase11\AI-STATUS-350.md.

import { BridgeError, type BridgeClient, type CommandResult } from "../bridge/index.js";
import { describeError } from "./phase1-check.js";

export const POLL_MS = 200;
const WRITE_EVERY_MS = 1000;
/** Watched on after the tool answered: whether Lightroom is still at it then. */
const AFTER_MS = 3000;

type Json = Record<string, unknown>;
type Seen = CommandResult<"ai_status">["photos"][number];
export type CheckPhoto = { uuid: string; filename: string };
/** `write`: a snapshot's answer, "ok" or the refusal's code; `update`: the plugin's record of its last AI update. */
export type Write = { at_ms: number; write: string; available: boolean | null; update: string | null };
export type Watched = { answer: Json; ms: number; lock_supported: boolean; changes: Array<{ at_ms: number; seen: Seen }>; unavailable_ms: number; polls: number; poll_errors: string[]; writes: Write[] };
export type CheckDeps = { client: BridgeClient; masked: CheckPhoto; denoised: CheckPhoto; tool: (name: string, args: Json) => Promise<Json>; say: (l: string) => void; after?: number; pollMs?: number };
export type CheckStep = { step: string; ok: boolean; detail: unknown };

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function status(client: BridgeClient, uuid: string): Promise<{ seen: Seen; lock: boolean }> {
  const res = await client.request("ai_status", { photo_uuids: [uuid] }, { timeoutMs: 30_000 });
  const seen = res.photos[0];
  if (!seen) throw new Error("ai_status answered no photo");
  return { seen, lock: res.supported.lock };
}

/** Why ai_status's answers are no observation; empty when they are one. */
function blind(rows: Seen[], lockSupported: boolean): string[] {
  const wrong = rows.flatMap((r) => (!r.found ? [`${r.uuid} not found`] : r.error ? [r.error] : []));
  if (rows.length === 0) wrong.push("no ai_status poll answered");
  else if (!lockSupported) wrong.push("isAvailableForEditing is not there (supported.lock false)");
  return [...new Set(wrong)];
}

async function tryWrite(client: BridgeClient, uuid: string): Promise<string> {
  try {
    await client.request("create_snapshot", { photo_uuid: uuid, name: `AVG aistatus ${Date.now()}` }, { timeoutMs: 90_000 });
    return "ok";
  } catch (err) {
    return err instanceof BridgeError ? err.code : String(err);
  }
}

/** Runs `work` and watches `uuid` until AFTER_MS after it answered. `changes` keeps each answer that differs from the one before. */
export async function watch(client: BridgeClient, uuid: string, work: () => Promise<Json>, after = AFTER_MS, pollMs = POLL_MS): Promise<Watched> {
  const t0 = performance.now();
  const at = (): number => Math.round(performance.now() - t0);
  let done: number | null = null;
  const answer = work()
    .catch((err: unknown) => ({ error: describeError(err) }))
    .finally(() => (done = at()));
  const out: Omit<Watched, "answer" | "ms"> = { lock_supported: false, changes: [], unavailable_ms: 0, polls: 0, poll_errors: [], writes: [] };
  const writes: Array<Promise<void>> = [];
  let [last, wrote, lockedSince] = ["", -Infinity, null as number | null];
  let available: boolean | null = null;
  while (done === null || at() - done < after) {
    const now = at();
    try {
      const { seen, lock } = await status(client, uuid);
      out.polls++;
      out.lock_supported ||= lock;
      available = seen.available ?? null;
      if (JSON.stringify(seen) !== last) out.changes.push({ at_ms: now, seen });
      last = JSON.stringify(seen);
    } catch (err) {
      out.poll_errors.push(`${now}: ${describeError(err)}`);
    }
    const locked = available === false;
    const began = locked && lockedSince === null;
    if (began) lockedSince = now;
    if (!locked && lockedSince !== null) [out.unavailable_ms, lockedSince] = [out.unavailable_ms + now - lockedSince, null];
    if (began || now - wrote >= WRITE_EVERY_MS) {
      wrote = now;
      const was = available;
      // Not awaited here: a write that waits for Lightroom's gate must not stop the polling.
      writes.push(
        (async () => {
          const write = await tryWrite(client, uuid);
          const update = await client.request("probe_write_gate", {}, { timeoutMs: 30_000 }).then((p) => (p.update?.uuid === uuid ? p.update.state : null), () => null);
          out.writes.push({ at_ms: now, write, available: was, update });
        })(),
      );
    }
    await sleep(pollMs);
  }
  if (lockedSince !== null) out.unavailable_ms += at() - lockedSince;
  await Promise.all(writes);
  return { answer: await answer, ms: done, ...out };
}

export async function runCheck(d: CheckDeps): Promise<CheckStep[]> {
  const { client, masked, denoised } = d;
  const steps: CheckStep[] = [];
  const step = async (name: string, fn: () => Promise<{ detail: object; wrong: string[] }>): Promise<void> => {
    d.say(`${name} ...`);
    try {
      const { detail, wrong } = await fn();
      steps.push({ step: name, ok: wrong.length === 0, detail: { ...detail, wrong } });
      if (wrong.length > 0) d.say(`  failed: ${wrong.join("; ")}`);
    } catch (err) {
      steps.push({ step: name, ok: false, detail: describeError(err) });
      d.say(`  did not run to its end: ${describeError(err)}`);
    }
  };
  const both = async () => {
    const res = await client.request("ai_status", { photo_uuids: [masked.uuid, denoised.uuid] }, { timeoutMs: 60_000 });
    return { detail: res, wrong: blind(res.photos, res.supported.lock) };
  };
  /** `done`: the statuses of `tool` that mean the work ran. */
  const watched = async (p: CheckPhoto, tool: string, args: Json, done: string[]) => {
    const w = await watch(client, p.uuid, () => d.tool(tool, args), d.after, d.pollMs);
    const got = (w.answer["photos"] as Array<{ status?: string }> | undefined)?.[0]?.status;
    const wrong = blind(w.changes.map((c) => c.seen), w.lock_supported);
    if (!got || !done.includes(got)) wrong.unshift(`${tool} answered ${got ?? "no photo"}, wanted ${done.join(" or ")}`);
    return { detail: w, wrong };
  };
  const updated = ["updated", "unchanged", "sent"];
  await step("idle: ai_status of both photos", both);
  await step("masked: a sky mask", () => watched(masked, "lr_create_mask_batch", { uuids: [masked.uuid], kind: "sky", sliders: { "local.exposure": -1 } }, ["created"]));
  await step("denoised: AI Denoise 30", () => watched(denoised, "lr_apply_denoise", { uuids: [denoised.uuid], amount: 30 }, ["applied", "amount_changed"]));
  await step("after both: ai_status", both);
  await step("masked: lr_update_ai_settings", () => watched(masked, "lr_update_ai_settings", { uuids: [masked.uuid] }, updated));
  await step("denoised: lr_update_ai_settings", () => watched(denoised, "lr_update_ai_settings", { uuids: [denoised.uuid] }, updated));
  await step("at the end: ai_status", both);
  return steps;
}
