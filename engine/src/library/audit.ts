// lr_audit_catalog's rules (GitHub issue #309 group 4; from upstream's audit_catalog [upstream claim: Automaat/
// lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/HandlerAudit.lua]): which facts of the plugin's audit_photos
// (Audit.lua) are a finding, and what was not looked at. The MCP side, with its time budget, is mcp\tools-audit.ts.
//
// Every check counts `not_checked`: the photos not reached yet and those whose fact Lightroom did not give. A check with
// found 0 is clean only when not_checked is 0 too. Differs from upstream [inference: what a photographer expects]:
// a virtual copy never counts as a second photo of its file name, and evidence names photos by uuid and file name.

import path from "node:path";
import type { AuditPhoto, AuditRead, BridgeClient, CommandPayloads, CommandResult } from "../bridge/index.js";
import { toToolError } from "../mcp/errors.js";
import { UNANSWERED } from "../sync/target.js";
import { nameKey } from "./by-name.js";
import { CATALOG_READ_TIMEOUT_MS } from "./search.js";

export const AUDIT_CHECKS = ["offline_original", "missing_smart_preview", "ai_masks", "duplicate_name", "missing_rights", "unpublished_edits", "missing_alt_text", "gps"] as const;
export type AuditCheck = (typeof AUDIT_CHECKS)[number];
/** Left out unless asked for: they would name a large share of an ordinary catalog [inference]. */
export const OPT_IN_CHECKS: readonly AuditCheck[] = ["missing_alt_text", "gps"];

const READS: Partial<Record<AuditCheck, AuditRead>> = { offline_original: "original", duplicate_name: "path", missing_smart_preview: "smart_preview", ai_masks: "ai_masks", missing_rights: "rights", missing_alt_text: "alt_text", gps: "gps" };

export type AuditFinding = { uuid: string; filename: string | null; copy_name?: string; path?: string; evidence?: string };
/** A finding (with or without words for it), a clean photo (false), or a fact that was not there (null). */
type Verdict = { evidence?: string } | false | null;

const lacks = (fact: boolean | undefined): Verdict => (fact === undefined ? null : fact ? false : {});

/** How many of these photos each folder holds, the fullest first (issue #329); photos sent without a path are left out. */
export function folderCounts(photos: readonly AuditFinding[]): Array<{ folder: string; photos: number }> {
  const counts = new Map<string, number>();
  for (const { path: p } of photos) if (p !== undefined) counts.set(path.win32.dirname(p), (counts.get(path.win32.dirname(p)) ?? 0) + 1);
  return [...counts].map(([folder, n]) => ({ folder, photos: n })).sort((a, b) => b.photos - a.photos || (a.folder < b.folder ? -1 : 1));
}

/** What one photo's facts say to a check that needs no other photo. */
export function judge(check: AuditCheck, p: AuditPhoto): Verdict {
  switch (check) {
    case "offline_original":
      return lacks(p.original);
    case "missing_smart_preview":
      return p.video ? false : lacks(p.smart_preview === undefined ? undefined : p.smart_preview === "present");
    case "ai_masks": {
      if (p.video) return false;
      if (p.ai_pending === undefined || p.ai_failed === undefined) return null;
      const said = [...(p.ai_failed > 0 ? [`${p.ai_failed} failed`] : []), ...(p.ai_pending > 0 ? [`${p.ai_pending} without a result`] : [])];
      return said.length > 0 ? { evidence: said.join(", ") } : false;
    }
    case "missing_rights":
      return p.copyright === undefined || p.usage_terms === undefined ? null : p.copyright || p.usage_terms ? false : {};
    case "missing_alt_text":
      return lacks(p.alt_text);
    case "gps":
      return p.gps === undefined ? null : p.gps ? {} : false;
    default:
      return false; // duplicate_name and unpublished_edits: CatalogAudit.findings
  }
}

const row = (p: AuditPhoto, evidence?: string): AuditFinding => ({ uuid: p.uuid as string, filename: p.filename ?? null, ...(p.copy_name ? { copy_name: p.copy_name } : {}), ...(p.path ? { path: p.path } : {}), ...(evidence !== undefined ? { evidence } : {}) });

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** One audit of one catalog, filled page by page. */
export class CatalogAudit {
  total = 0;
  scanned = 0;
  photosDone = false;
  publishDone: boolean;
  /** Services, collections and photos whose publish status Lightroom did not give. */
  publishUnread = 0;
  /** Photos were added or removed while it ran, so some may have been passed over. */
  changed = false;
  catalog: string | null = null;
  readonly checks: readonly AuditCheck[];
  readonly edited = new Map<string, AuditFinding>();
  private readonly seen = new Set<string>();
  private readonly found = new Map<AuditCheck, AuditFinding[]>();
  private readonly unread = new Map<AuditCheck, number>();
  private readonly names = new Map<string, AuditPhoto[]>();

  constructor(checks: readonly AuditCheck[]) {
    this.checks = checks;
    this.publishDone = !checks.includes("unpublished_edits");
  }

  get complete(): boolean {
    return this.photosDone && this.publishDone;
  }

  reads(): AuditRead[] {
    return this.checks.flatMap((c) => READS[c] ?? []);
  }

  add(page: CommandResult<"audit_photos">): void {
    this.catalog ??= page.catalog_path;
    if (this.scanned > 0 && page.count !== this.total) this.changed = true;
    this.total = page.count;
    this.scanned += page.photos.length;
    this.photosDone = page.photos.length === 0 || this.scanned >= this.total;
    for (const p of page.photos) {
      if (p.uuid !== undefined && this.seen.has(p.uuid)) {
        this.changed = true; // the list moved under the pages
        continue;
      }
      if (p.uuid !== undefined) this.seen.add(p.uuid);
      for (const check of this.checks) this.note(check, p);
    }
  }

  private note(check: AuditCheck, p: AuditPhoto): void {
    if (check === "unpublished_edits") return;
    let v = p.uuid === undefined ? null : judge(check, p);
    if (check === "duplicate_name" && v !== null && !p.virtual_copy) {
      if (!p.filename) v = null;
      else push(this.names, nameKey(p.filename), p);
    }
    if (v === null) this.unread.set(check, (this.unread.get(check) ?? 0) + 1);
    else if (v) push(this.found, check, row(p, v.evidence));
  }

  findings(check: AuditCheck): AuditFinding[] {
    if (check === "unpublished_edits") return [...this.edited.values()];
    if (check !== "duplicate_name") return this.found.get(check) ?? [];
    return [...this.names.entries()]
      .filter(([, photos]) => photos.length > 1)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([, photos]) => photos.map((p) => row(p, `${photos.length} photos have this name`)));
  }

  /** Per check: how many photos it names, and how many it could say nothing about. */
  summary(): Partial<Record<AuditCheck, { found: number; not_checked: number }>> {
    const ahead = Math.max(0, this.total - this.scanned);
    return Object.fromEntries(
      this.checks.map((c) => {
        const found = this.findings(c).length;
        if (c === "unpublished_edits") return [c, { found, not_checked: this.publishDone && this.publishUnread === 0 ? 0 : Math.max(0, this.total - found) }];
        return [c, { found, not_checked: ahead + (this.unread.get(c) ?? 0) }];
      }),
    );
  }
}

const PUBLISH_PAGE = 200;

/**
 * The photos edited since they were last published, into `audit.edited`: every publish service, collection and photo by
 * get_publish_status (Publish.lua). It yields after each command, so that the caller can stop and go on later. What
 * Lightroom refuses to read is counted in publishUnread; a command without an answer throws, and the caller starts anew.
 */
export async function* readPublished(client: Pick<BridgeClient, "request">, audit: CatalogAudit): AsyncGenerator<void, void, void> {
  type Status = CommandResult<"get_publish_status">;
  type Ids = Pick<CommandPayloads["get_publish_status"], "service_id" | "collection_id">;
  audit.publishUnread = 0;
  async function* pages(ids: Ids): AsyncGenerator<Status, void, void> {
    for (let offset = 0, count = 1; offset < count; offset += PUBLISH_PAGE) {
      let page: Status;
      try {
        page = await client.request("get_publish_status", { ...ids, offset, limit: PUBLISH_PAGE }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
      } catch (err) {
        const { code } = toToolError(err);
        if (UNANSWERED.has(code) || code === "FEATURE_UNAVAILABLE") throw err;
        audit.publishUnread++;
        return;
      }
      count = page.count;
      yield page;
    }
  }
  for await (const services of pages({})) {
    yield;
    for (const s of services.services ?? []) {
      if (s.unavailable) audit.publishUnread++;
      if (s.service_id === undefined) continue;
      for await (const collections of pages({ service_id: s.service_id })) {
        yield;
        for (const c of collections.collections ?? []) {
          if (c.unavailable) audit.publishUnread++;
          if (c.collection_id === undefined) continue;
          for await (const { photos } of pages({ service_id: s.service_id, collection_id: c.collection_id })) {
            for (const p of photos ?? []) {
              if (p.uuid === undefined || p.status === "unavailable") audit.publishUnread++;
              else if (p.status === "edited") audit.edited.set(p.uuid, { uuid: p.uuid, filename: p.filename ?? null });
            }
            yield;
          }
        }
      }
    }
  }
}
