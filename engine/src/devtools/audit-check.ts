// `npm run audit:check` (GitHub issue #309 group 4): the steps; the CLI (audit-check-cli.ts) makes the photos, connects and
// puts everything back. Report: docs\reports\phase11\AUDIT-309.md. The audit reads the whole open catalog; what is judged
// is only what it says about the check's own photos.

import { AUDIT_CHECKS, type AuditCheck } from "../library/index.js";
import type { Tools } from "../mcp/index.js";
import { call, step, type Json, type StepLog } from "./library-check.js";

/** `one`: a raw that gets every fact; `sameA`, `sameB`: two JPEGs of one file name; `lost`: a JPEG whose file is taken away. */
export type Photos = { one: string; sameA: string; sameB: string; lost: string };
export type Check = StepLog & { photos: Photos; /** Takes `lost`'s file off the disk. */ hide: () => void };

const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** Calls to the end of one audit [inference: far more than a catalog needs; a stop, not a target]. */
const MAX_CALLS = 200;

/** One audit to its end: its last answer and every call's time. */
export async function wholeAudit(tools: Tools, checks: readonly AuditCheck[], say: (l: string) => void): Promise<{ last: Json; calls: number[] }> {
  const calls: number[] = [];
  let last: Json = {};
  for (let args: Json = { checks: [...checks] }; calls.length < MAX_CALLS; args = { audit_id: last["audit_id"] }) {
    const start = performance.now();
    last = await call(tools, "lr_audit_catalog", args);
    calls.push(Math.round(performance.now() - start));
    if (last["complete"] !== false) break;
    say(`  ${String(last["scanned"])} of ${String(last["photos"])} photos read ...`);
  }
  return { last, calls };
}

/** What `check` found among `mine`, all its pages read. */
async function named(tools: Tools, audit_id: unknown, check: AuditCheck, mine: ReadonlySet<string>): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 200) {
    const shown = (await call(tools, "lr_audit_catalog", { audit_id, show: check, limit: 200, offset }))["shown"] as Json | undefined;
    if (!shown) throw new Error(`${check}: no list`);
    out.push(...list(shown["photos"]).map((p) => String(p["uuid"])).filter((u) => mine.has(u)));
    if (shown["has_more"] !== true) return out.sort();
  }
}

export async function runSteps(c: Check): Promise<void> {
  const { tools } = c;
  const { one, sameA, sameB, lost } = c.photos;
  let copy = "";
  await step(c, "one photo gets rights, alt text, a position, a Smart Preview and a virtual copy; one loses its file", async () => {
    const iptc = await call(tools, "lr_set_iptc", { uuids: [one], copyright: "AVG audit check", alt_text: "A hill" });
    const gps = await call(tools, "lr_set_gps", { uuids: [one], position: { latitude: 47.6, longitude: -122.3 } });
    const smart = await call(tools, "lr_smart_previews", { uuids: [one], action: "build" });
    const made = await call(tools, "lr_create_virtual_copies", { uuids: [one], copy_name: "AVG audit check" });
    copy = String(list(made["photos"])[0]?.["copy_uuid"] ?? "");
    c.hide();
    return { checks: { "text written": list(iptc["photos"]).length === 1, "position written": list(gps["photos"]).length === 1, "Smart Preview built": list(smart["photos"])[0]?.["after"] === "present", "copy made": copy !== "" }, detail: { iptc, gps, smart, made } };
  });
  await step(c, "lr_audit_catalog names exactly the check's photos it should", async () => {
    const { last, calls } = await wholeAudit(tools, AUDIT_CHECKS, c.say);
    // The copy is left out: what a virtual copy takes over from its photo is not this check's question, but it never makes a duplicate name.
    const mine = new Set([one, sameA, sameB, lost]);
    const expected: Record<AuditCheck, string[]> = {
      offline_original: [lost], missing_smart_preview: [sameA, sameB, lost], ai_masks: [], duplicate_name: [sameA, sameB],
      missing_rights: [sameA, sameB, lost], unpublished_edits: [], missing_alt_text: [sameA, sameB, lost], gps: [one],
    };
    const checks: Record<string, boolean> = { "read to its end": last["complete"] === true && last["scanned"] === last["photos"] };
    const found: Json = {};
    for (const check of AUDIT_CHECKS) {
      found[check] = await named(tools, last["audit_id"], check, mine);
      checks[check] = same(found[check], [...expected[check]].sort());
    }
    checks["the virtual copy is no duplicate"] = (await named(tools, last["audit_id"], "duplicate_name", new Set([copy]))).length === 0;
    return { checks, detail: { photos: c.photos, found, last, calls_ms: calls } };
  });
}

/** Counts and times of an audit of the open catalog, with no photo named: for a catalog nothing may be written to. */
export async function readOnly(c: StepLog): Promise<void> {
  await step(c, "lr_audit_catalog over the open catalog, only reading", async () => {
    const { last, calls } = await wholeAudit(c.tools, AUDIT_CHECKS, c.say);
    const rows = Object.values((last["checks"] ?? {}) as Record<string, { found: number; not_checked: number }>);
    return {
      checks: { "read to its end": last["complete"] === true && last["scanned"] === last["photos"], "every check counted": rows.length === AUDIT_CHECKS.length, "no call over 45 s": calls.every((t) => t < 45_000) },
      detail: { code: last["code"], message: last["message"], photos: last["photos"], scanned: last["scanned"], checks: last["checks"], notes: last["notes"], calls_ms: calls },
    };
  });
}
