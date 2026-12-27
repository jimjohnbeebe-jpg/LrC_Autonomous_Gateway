// The AI-mask commands in the Lightroom sim (plugin 0.16.0, plugin\LrC-AVG.lrplugin\Masks.lua, Pending.lua).
// The sim keeps masks as the table its apply_settings writes (lightroom-sim.ts); here:
//   - the guard (Pending.lua): an update with `watch` makes apply_settings, apply_snapshot, create_snapshot
//     and create_ai_mask_dc on that photo answer ai_compute_pending (each counted in `refusedPending`) while
//     an AI part of a listed entry (any part, plugin 0.21.0) has neither digest nor ErrorReason; a read of the table that shows
//     them answered clears it, as does an update that failed or was abandoned. `tableRoute` "late": the
//     update's record says done at once, and the entry computes only at `finishLate()` (digests came after
//     the update returned in capture 3, docs\reports\phase6\masks-capture\capture3-check.json `4_*`);
//   - restartLightroom: a new process_started_at in hello, the guard and the update's record gone, the
//     gate free, nothing computing, and the bridge dropped, so the engine connects again;
//   - update_ai_settings finds the photo by uuid and answers "started" at once, as plugin 0.14.0's task
//     does (PR C step 2c). A component with InstanceIDs (one person's mask) gets InstanceBounds, the
//     boxes of `people` (capture 4's two people by default, docs\reports\phase6\masks-capture\
//     capture4-row6_people_by_hand.json), or ErrorReason 1 when `people` is empty; `personDrift` makes
//     it come back as MaskSubType 3 + 13 without InstanceIDs, as the engine's instance-less entry did;
//     `instanceFromPoint` sets the probe's instance to the person at its point (what Lightroom does is
//     [unverified]). The update's record carries the engine's request_id (`foreignUpdate`: another one's). With `tableRoute` "computes" every AI component without a digest gets its digests,
//     as Lightroom did in capture 1 (docs\reports\phase6\masks-capture\check.json `7_sky`); "absent"
//     gives it ErrorReason 1 instead (what Lightroom does for a kind the photo lacks is [unverified]);
//     "never" leaves it uncomputed; "unavailable" answers feature_unavailable; "failed" / "abandoned"
//     leave it uncomputed and probe_write_gate reports that state;
//   - `gate` "dialog": the update holds the write gate for `heldProbes` probes, as Lightroom's error
//     dialog did in Jim's step-2 run, then the user clicks OK and nothing has computed; "slow": the
//     same hold, then it computes (a cold model); `releaseState` "failed": the update reports it raised
//     once the hold ends. While the gate is held, writes answer gate_busy
//     and exports export_failed (each counted in `blocked`); reads answer;
//   - clear_pending_ai drops the guard on the photo (plugin 0.20.0, issue #124);
//   - apply_settings_ai (Develop.lua applySettingsAi, issue #274): apply_settings, then the photo's AI masks computed as
//     `tableRoute` says; `aiWrite` "unknown" answers as an older plugin, "unavailable" as a Lightroom before 16;
//   - probe_write_gate: "aborted" while the gate is held, else "executed", with the update's record;
//     `probe` "unknown" answers unknown_command, as a plugin without it;
//   - create_ai_mask_dc refuses a missing target_uuid or another selected photo (MaskProbe.lua begin);
//     with `dc` "works" it adds Lightroom's own entry for the subtype (capture 1's, 3_dump-1.json, with
//     new ids) and answers its id; "none" answers no new id; "unknown" answers unknown_command, as a
//     plugin without the command.
// Only the answers' shapes are the plugin's; nothing here is a claim about Lightroom.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { boundsOf, pickInstance } from "../../src/params/mask-person.js";
import { C, IMAGE, M, MASK_TABLE_KEY, RADIAL, RANGE, WHAT, aiError, computed } from "../../src/params/mask-table.js";
import type { FakePlugin, FakeReply } from "./fake-plugin.js";
import { findPhoto, type CatalogSim } from "./lightroom-sim-catalog.js";

/** Jim's five-entry table from capture 1 (linear, radial, sky, subject, luminance). */
export const captureTable = (
  JSON.parse(readFileSync(fileURLToPath(new URL("../../../docs/reports/phase6/masks-capture/3_dump-1.json", import.meta.url)), "utf8")) as Record<string, unknown>
)[MASK_TABLE_KEY] as Array<Record<string, unknown>>;

type Entry = Record<string, unknown>;
const fail = (code: string, message: string, recoverable: boolean): FakeReply => ({ ok: false, error: { code, message, recoverable } });
const parts = (e: Entry): Entry[] => (e[C.masks] as Entry[] | undefined) ?? [];

export class SimMasks {
  tableRoute: "computes" | "late" | "absent" | "never" | "unavailable" | "failed" | "abandoned" = "computes";
  gate: "free" | "dialog" | "slow" = "free";
  heldProbes = 3;
  /** What the update's record says once the gate is free again; "running": Lightroom still works on it after its gate. */
  releaseState: "done" | "failed" | "running" = "done";
  people: Array<{ Top: number; Left: number; Bottom: number; Right: number }> = [
    { Top: 0.374479, Right: 0.532342, Left: 0.156001, Bottom: 0.785937 },
    { Top: 0.409896, Right: 0.823936, Left: 0.349014, Bottom: 1 },
  ];
  /** true: every one-person entry drifts; "wanted": only the wanted entry (not the probe, instance 0 of Entire Person). */
  personDrift: boolean | "wanted" = false;
  instanceFromPoint = false;
  foreignUpdate = false;
  aiWrite: "works" | "unknown" | "unavailable" = "works";
  /** probe_write_gate: answered; "unknown" as a plugin without it; "silent": no answer (a stuck plugin). */
  probe: "known" | "unknown" | "silent" = "known";
  /** "late": the mask shows in the table only after the command's wait, so it answers no new id. */
  dc: "works" | "late" | "none" | "unknown" = "works";
  readonly calls: string[] = [];
  /** Writes and exports refused while the gate was held. */
  readonly blocked: string[] = [];
  /** Probes left while the update holds the gate, and what happens when it lets go. */
  held = 0;
  release: () => void = () => undefined;
  update: { uuid: string; request_id?: string; state: string; error?: string } | null = null;
  /** The guard (Pending.lua): the entries each photo waits for, by uuid. */
  readonly guard = new Map<string, string[]>();
  /** Writes the guard refused, by command name. */
  readonly refusedPending: string[] = [];
  /** Photos whose last update was asked with `hold`: writes are refused while it runs. */
  readonly holds = new Set<string>();
  /** tableRoute "late": computes the photo's waiting entries now. */
  finishLate: () => void = () => undefined;
}

/** What the masks commands need of the sim. */
export type MaskSim = CatalogSim & { readonly masks: SimMasks; settingsOf(uuid: string): Record<string, unknown> };

function table(settings: Record<string, unknown>): Entry[] {
  const t = settings[MASK_TABLE_KEY];
  if (!Array.isArray(t)) settings[MASK_TABLE_KEY] = [];
  return settings[MASK_TABLE_KEY] as Entry[];
}

/** Lightroom's entry for an AI subtype, with new ids, computed (capture 1's sky or subject; background as the subject with its subtype). */
function dcEntry(subtype: string): Entry {
  const sky = captureTable[2] as Entry;
  const subject = captureTable[3] as Entry;
  const e = structuredClone(subtype === "sky" ? sky : subject);
  e[C.id] = randomUUID().toUpperCase();
  const m = parts(e)[0] as Entry;
  m[M.id] = randomUUID().toUpperCase();
  if (subtype === "background") Object.assign(m, { [IMAGE.subType]: 0, [IMAGE.subCategory]: 22 });
  return e;
}

/** The uncomputed AI components of a photo. */
const pending = (sim: MaskSim, uuid: string): Entry[] => table(sim.settingsOf(uuid)).flatMap(parts).filter((m) => m[M.what] === WHAT.image && m[IMAGE.digest] === undefined);

function compute(sim: MaskSim, uuid: string, route = sim.masks.tableRoute): void {
  const sm = sim.masks;
  for (const m of pending(sim, uuid)) {
    const person = Array.isArray(m[IMAGE.instanceIds]);
    if (route === "absent" || (person && route === "computes" && sm.people.length === 0)) m[IMAGE.errorReason] = 1;
    else if (route === "computes") {
      m[IMAGE.digest] = `D0D0D0D0D0D0D0D0D0D0D0D0D0D0D0D0${uuid === sim.selected ? "" : uuid}`; // another photo, another result
      if (person) m[IMAGE.instanceBounds] = structuredClone(sm.people);
      const probe = m[IMAGE.subCategory] === 20036 && (m[IMAGE.instanceIds] as Array<Record<string, unknown>>)[0]?.[IMAGE.instanceId] === 0;
      if (probe && sm.instanceFromPoint) {
        const [x, y] = String(m[IMAGE.referencePoint]).split(" ").map(Number);
        const n = pickInstance(boundsOf(m), [x as number, y as number]);
        if (n !== null) m[IMAGE.instanceIds] = [{ [IMAGE.instanceId]: n }];
      }
      if (person && (sm.personDrift === true || (sm.personDrift === "wanted" && !probe))) {
        Object.assign(m, { [IMAGE.subType]: 3, [IMAGE.subCategory]: 13 });
        delete m[IMAGE.instanceIds];
      }
    }
  }
}

function updateAiSettings(sim: MaskSim, p: Record<string, unknown>): FakeReply {
  const sm = sim.masks;
  sm.calls.push("update_ai_settings");
  const uuid = findPhoto(sim, p);
  if (typeof uuid !== "string") return uuid;
  const rid = sm.foreignUpdate ? "another-request" : typeof p["request_id"] === "string" ? (p["request_id"] as string) : undefined;
  const rec = (state: string, error?: string) => ({ uuid, ...(rid ? { request_id: rid } : {}), state, ...(error ? { error } : {}) });
  if (sm.tableRoute === "unavailable") return fail("feature_unavailable", "Computing an AI mask needs Lightroom Classic 13.3 or later: photo:updateAISettings not found in this Lightroom Classic 13.1", true); // Needs.lua's wording
  const { ids, hold } = (p["watch"] ?? {}) as { ids?: unknown; hold?: boolean };
  if (hold) sm.holds.add(uuid);
  else sm.holds.delete(uuid);
  const guarded = Array.isArray(ids) && (ids.length > 0 || hold === true);
  if (guarded) sm.guard.set(uuid, [...(sm.guard.get(uuid) ?? []), ...(ids as string[])]);
  const started = (ms: number): FakeReply => ({ ok: true, payload: { uuid, status: "started", state: "started", guarded, command_ms: ms } });
  if (sm.tableRoute === "failed" || sm.tableRoute === "abandoned") {
    sm.update = rec(sm.tableRoute, sm.tableRoute === "failed" ? "dry: updateAISettings raised" : undefined);
    sm.guard.delete(uuid); // nothing computes
    return started(1);
  }
  if (sm.gate === "free") {
    if (sm.tableRoute === "late") sm.finishLate = () => compute(sim, uuid, "computes");
    else compute(sim, uuid);
    sm.update = rec("done");
    return started(2);
  }
  sm.update = rec("running");
  sm.held = sm.heldProbes;
  const slow = sm.gate === "slow";
  sm.release = () => {
    if (slow) compute(sim, uuid);
    sm.update = sm.releaseState === "failed" ? rec("failed", "dry: updateAISettings raised after the dialog") : rec(sm.releaseState);
    if (sm.releaseState === "failed") sm.guard.delete(uuid);
  };
  return started(1);
}

/** Pending.lua's refusal of a write to photo `uuid`: while an AI part of an entry it waits for (any part, plugin 0.21.0) has no answer; cleared once none waits. */
function refusal(sim: MaskSim, uuid: string): FakeReply | null {
  const ids = sim.masks.guard.get(uuid);
  if (!ids) return null;
  const busy = fail("ai_compute_pending", "Lightroom is still computing an AI mask on this photo: wait, or restart Lightroom", false);
  if (sim.masks.holds.has(uuid) && sim.masks.update?.uuid === uuid && sim.masks.update.state === "running") return busy;
  const waiting = table(sim.settingsOf(uuid)).some((e) => ids.includes(String(e[C.id])) && parts(e).some((m) => m[M.what] === WHAT.image && !computed(m) && aiError(m) === null));
  if (!waiting) {
    sim.masks.guard.delete(uuid);
    return null;
  }
  return busy;
}

/** A Lightroom restart: a new process in hello; the guard, the update's record and a held gate gone (a new Lua state); the bridge dropped, so the engine connects again. */
export function restartLightroom(sim: MaskSim & { processStartedAt: string }, plugin: FakePlugin, startedAt = new Date().toISOString()): void {
  const sm = sim.masks;
  sim.processStartedAt = startedAt;
  sm.guard.clear();
  [sm.update, sm.held, sm.probe] = [null, 0, "known"];
  sm.release = () => undefined;
  sm.finishLate = () => undefined;
  plugin.dropEventClient();
}

function probeWriteGate(sim: MaskSim): FakeReply {
  const sm = sim.masks;
  sm.calls.push("probe_write_gate");
  if (sm.probe === "unknown") return fail("unknown_command", "unknown command probe_write_gate", false);
  if (sm.probe === "silent") return "silent";
  const update = sm.update ? { update: { ...sm.update } } : {};
  if (sm.held > 0) {
    sm.held--;
    if (sm.held === 0) sm.release();
    return { ok: true, payload: { status: "aborted", ms: 500, ...update } };
  }
  return { ok: true, payload: { status: "executed", ms: 1, ...update } };
}

function createAiMaskDc(sim: MaskSim, p: Record<string, unknown>): FakeReply {
  sim.masks.calls.push("create_ai_mask_dc");
  if (sim.masks.dc === "unknown") return fail("unknown_command", "unknown command create_ai_mask_dc", false);
  const target = p["target_uuid"];
  if (typeof target !== "string" || target === "") return fail("bad_request", "target_uuid must be a non-empty string", false);
  if (sim.selected === "") return fail("no_target_photo", "No photo is selected in Lightroom", true);
  if (sim.selected !== target) return fail("target_mismatch", `The selected photo (${sim.selected}) is not the target (${target})`, true);
  const steps = [{ step: "createNewMask_" + String(p["subtype"]), ok: true, ms: 1 }];
  if (sim.masks.dc === "none") return { ok: true, payload: { uuid: target, steps, new_ids: [], waited_ms: 12000 } };
  const e = dcEntry(String(p["subtype"]));
  table(sim.settingsOf(target)).push(e);
  return { ok: true, payload: { uuid: target, steps, new_ids: sim.masks.dc === "late" ? [] : [e[C.id]], waited_ms: sim.masks.dc === "late" ? 12000 : 900 } };
}

/**
 * A written radial stored as Lightroom stores it: Flipped = !MaskInverted (issue #79; MaskInverted true
 * read back with Flipped false [handle: docs\reports\phase8\S10\census\s10__DSC0103.NEF__Copy 1.json
 * "AVG vignette"]; Flipped true when not inverted on every captured radial [handle: grep '"Flipped"' over
 * docs\reports\phase6 and phase8, 2026-10-11: 11 true, 2 false, both in the DSC0103 "Copy 1" census with
 * MaskInverted true]; un-inverting is [inference]).
 */
function flipRadials(p: Record<string, unknown>): void {
  const t = (p["settings"] as Entry | undefined)?.[MASK_TABLE_KEY];
  if (!Array.isArray(t)) return;
  for (const m of (t as Entry[]).flatMap(parts)) if (m[M.what] === WHAT.radial) m[RADIAL.flipped] = m[M.inverted] !== true;
}

/** Install the masks commands; call after the Develop commands, whose writes and exports it holds while the gate is held. */
export function installMasks(sim: MaskSim, plugin: FakePlugin): void {
  plugin.handlers.set("update_ai_settings", (p) => updateAiSettings(sim, p));
  plugin.handlers.set("probe_write_gate", () => probeWriteGate(sim));
  plugin.handlers.set("create_ai_mask_dc", (p) => createAiMaskDc(sim, p));
  // Pending.lua clearPhoto (plugin 0.20.0, issue #124).
  plugin.handlers.set("clear_pending_ai", (p) => {
    sim.masks.calls.push("clear_pending_ai");
    const uuid = p["photo_uuid"];
    if (typeof uuid !== "string" || uuid === "") return fail("bad_request", "photo_uuid must be a non-empty string", false);
    return { ok: true, payload: { photo_uuid: uuid, cleared: sim.masks.guard.delete(uuid) } };
  });
  for (const name of ["apply_settings", "apply_snapshot", "create_snapshot", "export_preview", "create_ai_mask_dc"]) {
    const real = plugin.handlers.get(name);
    if (!real) continue;
    plugin.handlers.set(name, (p, id) => {
      const uuid = typeof p["photo_uuid"] === "string" ? p["photo_uuid"] : typeof p["target_uuid"] === "string" ? p["target_uuid"] : sim.selected;
      const refused = name === "export_preview" ? null : refusal(sim, uuid); // the guard first, before the gate (Pending.lua)
      if (refused) {
        sim.masks.refusedPending.push(name);
        return refused;
      }
      if (name === "apply_settings") flipRadials(p);
      if (sim.masks.held === 0 || name === "create_ai_mask_dc") return real(p, id);
      sim.masks.blocked.push(name);
      return name === "export_preview"
        ? fail("export_failed", "the export wrote no JPEG", true)
        : fail("gate_busy", `Lightroom's catalog stayed busy for 60 s, so '${String(p["history_name"] ?? name)}' was not written`, true);
    });
  }
  const write = plugin.handlers.get("apply_settings");
  if (!write) return;
  plugin.handlers.set("apply_settings_ai", async (p, id) => {
    if (sim.masks.aiWrite === "unknown") return fail("unknown_command", "unknown command apply_settings_ai", false);
    if (sim.masks.aiWrite === "unavailable") return fail("feature_unavailable", "Copying AI masks to other photos needs Lightroom Classic 16.0 or later: catalog:applyDevelopSettings not found in this Lightroom Classic 15.6", true);
    if (Object.keys((p["settings"] as Entry | undefined) ?? {}).length === 0) return fail("bad_request", "settings must be a non-empty object", false);
    const res = await write(p, id);
    if (typeof res === "string" || !res.ok) return res;
    const uuid = String(p["photo_uuid"]);
    compute(sim, uuid);
    // Lightroom moved a luminance range's sample point and pin to a place of the photo with those tones, LumRange as
    // written [handle: docs\reports\phase11\SYNC-MASKS-274.md "Observed", photo B].
    for (const e of (sim.settingsOf(uuid)[MASK_TABLE_KEY] as Entry[] | undefined) ?? []) {
      const range = parts(e)[0]?.[RANGE.holder] as Entry | undefined;
      if (range?.[RANGE.type] === 2) Object.assign(range, { [RANGE.sampleInfo]: "0 0.472721 0.191375" });
    }
    return { ok: true, payload: { ...(res.payload as Entry), read_back: structuredClone(sim.settingsOf(uuid)) } };
  });
}
