// lr_audit_catalog (GitHub issue #309 group 4; library\audit.ts has the rules, the plugin's Audit.lua reads the facts).
// It reads the whole catalog, so a call stops after the call budget and answers what it has; the audit is kept here for
// KEEP_MS after its last use, and audit_id goes on with it or lists the photos of one check. One audit at a time: a new
// one replaces it. Nothing is written.

import { randomUUID } from "node:crypto";
import { AUDIT_CHECKS, CALL_BUDGET_MS, CATALOG_READ_TIMEOUT_MS, CatalogAudit, OPT_IN_CHECKS, folderCounts, readPublished, type AuditCheck } from "../library/index.js";
import { aiWatch } from "../params/index.js";
import { callCancelled } from "./call-context.js";
import { ToolError } from "./errors.js";
import type { Budget } from "./tools-files.js";
import { ms, run, type ToolContext, type ToolOutput } from "./tools-shared.js";

export const DEFAULT_SHOWN = 50;
export const MAX_SHOWN = 200;
/** Folders counted in one answer [inference: the figure]. */
const MAX_FOLDERS = 20;
export const KEEP_MS = 1_800_000;
/** One command's page: with the call budget it ends well before the 50 s call deadline (deadline.ts) [inference: the figures]. */
const PAGE = { limit: 1000, seconds: 8 } as const;

export type AuditArgs = { checks?: AuditCheck[] | undefined; audit_id?: string | undefined; show?: AuditCheck | undefined; limit?: number | undefined; offset?: number | undefined };
type Kept = { id: string; started: string; until: number; audit: CatalogAudit; publish: AsyncGenerator<void, void, void> | null };

const kept = new WeakMap<ToolContext, Kept>();

const gone = (why: string): ToolError => new ToolError("AUDIT_EXPIRED", `${why} Start a new audit: call lr_audit_catalog without audit_id.`, true);

function auditFor(ctx: ToolContext, args: AuditArgs, now: number): Kept {
  if (args.audit_id === undefined) {
    const k: Kept = { id: randomUUID(), started: ctx.now().toISOString(), until: now + KEEP_MS, audit: new CatalogAudit(args.checks ?? AUDIT_CHECKS.filter((c) => !OPT_IN_CHECKS.includes(c))), publish: null };
    kept.set(ctx, k);
    return k;
  }
  const k = kept.get(ctx);
  if (!k || k.id !== args.audit_id || k.until <= now) throw gone("This audit is no longer kept.");
  const open = ctx.deps.client.hello()?.catalog_path;
  if (open !== undefined && k.audit.catalog !== null && open !== k.audit.catalog) throw gone("Another catalog is open in Lightroom now.");
  k.until = now + KEEP_MS;
  return k;
}

/** One command further: a page of photos, then the publish services. */
async function advance(ctx: ToolContext, k: Kept): Promise<void> {
  const { client } = ctx.deps;
  const { audit } = k;
  if (!audit.photosDone) {
    const reads = audit.reads();
    const page = await client.request("audit_photos", { offset: audit.scanned, ...PAGE, reads, ...(reads.includes("ai_masks") ? { watch: aiWatch([]) } : {}) }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    if (audit.catalog !== null && page.catalog_path !== audit.catalog) throw gone("Another catalog is open in Lightroom now.");
    audit.add(page);
    return;
  }
  k.publish ??= readPublished(client, audit);
  try {
    if ((await k.publish.next()).done) audit.publishDone = true;
  } catch (err) {
    k.publish = null; // a finished generator would read as done
    throw err;
  }
}

function shown(audit: CatalogAudit, args: AuditArgs): Record<string, unknown> {
  if (args.show === undefined) return {};
  const all = audit.findings(args.show);
  const offset = args.offset ?? 0;
  const photos = all.slice(offset, offset + (args.limit ?? DEFAULT_SHOWN));
  const folders = folderCounts(all);
  const by = folders.length > 0 ? { folders: folders.slice(0, MAX_FOLDERS), ...(folders.length > MAX_FOLDERS ? { more_folders: folders.length - MAX_FOLDERS } : {}) } : {};
  return { shown: { check: args.show, count: all.length, ...by, offset, has_more: offset + photos.length < all.length, photos } };
}

export function auditCatalog(ctx: ToolContext, args: AuditArgs, budget: Budget = { now: () => performance.now(), ms: CALL_BUDGET_MS }): Promise<ToolOutput> {
  return run(ctx, "lr_audit_catalog", args, async () => {
    await ctx.deps.ensureBridge();
    const work = async (): Promise<ToolOutput> => {
      const start = budget.now();
      const k = auditFor(ctx, args, start);
      const { audit } = k;
      if (args.show !== undefined && !audit.checks.includes(args.show)) throw new ToolError("INVALID_ARGUMENTS", `This audit did not look for ${args.show}: it has ${audit.checks.join(", ")}.`, false);
      // At least one command a call, however slow, so that calling again always gets further.
      while (!audit.complete && !callCancelled()) {
        await advance(ctx, k);
        if (budget.now() - start > budget.ms) break;
      }
      const { complete, scanned, total } = audit;
      const left_out = AUDIT_CHECKS.filter((c) => !audit.checks.includes(c));
      const notes = [
        ...(audit.changed ? ["Photos were added to or removed from the catalog during the audit, so some may have been passed over: start a new audit for exact numbers."] : []),
        ...(audit.publishUnread > 0 ? [`Lightroom could not read ${audit.publishUnread} publish services, collections or photos: unpublished_edits is not complete.`] : []),
      ];
      const json = {
        ok: true,
        audit_id: k.id,
        started: k.started,
        complete,
        photos: total,
        scanned,
        checks: audit.summary(),
        ...(left_out.length > 0 ? { left_out } : {}),
        ...shown(audit, args),
        ...(notes.length > 0 ? { notes } : {}),
        ...(complete ? {} : { next: `Not finished: ${scanned} of ${total} photos read${audit.photosDone ? ", the publish services still to read" : ""}. Call again with audit_id "${k.id}" until \`complete\` is true. Until then more photos may be found.` }),
      };
      return { json, log: { complete, scanned, total, checks: json.checks, total_ms: ms(start) } };
    };
    return ctx.sessions ? ctx.sessions.whenIdle("lr_audit_catalog", work) : work();
  });
}
