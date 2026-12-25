// The MCP definition of issue #309 group 4's lr_audit_catalog (tools-audit.ts). Upstream's name: audit_catalog
// [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/tool-contracts.ts].

import { z } from "zod";
import { AUDIT_CHECKS } from "../library/index.js";
import type { ToolDef } from "./defs-shared.js";
import { DEFAULT_SHOWN, MAX_SHOWN, auditCatalog } from "./tools-audit.js";

const auditArgs = z
  .object({
    checks: z.array(z.enum(AUDIT_CHECKS)).min(1).refine((c) => new Set(c).size === c.length, "checks must be distinct").optional().describe("what to look for (default: all but missing_alt_text and gps); not with audit_id"),
    audit_id: z.string().min(1).optional().describe("the `audit_id` of an earlier answer: goes on with that audit, or lists photos of it"),
    show: z.enum(AUDIT_CHECKS).optional().describe("list the photos this check found"),
    limit: z.number().int().min(1).max(MAX_SHOWN).optional().describe(`with show: how many photos, 1-${MAX_SHOWN} (default ${DEFAULT_SHOWN})`),
    offset: z.number().int().min(0).optional().describe("with show: how many to skip, for the next page (default 0)"),
  })
  .refine((a) => a.audit_id === undefined || a.checks === undefined, "checks belong to a new audit: leave out checks or audit_id")
  .refine((a) => a.show !== undefined || (a.limit === undefined && a.offset === undefined), "limit and offset need show");

export const AUDIT_DEFS: ToolDef[] = [
  {
    name: "lr_audit_catalog",
    title: "Look through the whole catalog for problems",
    description:
      "Look through every photo of the open catalog. `checks` gives a count for each: offline_original (the file is not where Lightroom expects it, for example an unplugged drive), " +
      "missing_smart_preview, ai_masks (AI masks that failed or have no result yet), duplicate_name (photos sharing a file name; virtual copies do not count), missing_rights (neither a copyright " +
      "notice nor usage terms), unpublished_edits (edited since last published), and only when asked for missing_alt_text and gps (has a position; useful before sharing). `found` is how many photos; " +
      "`not_checked` how many it could say nothing about: found 0 means none only when not_checked is 0. A large catalog takes several calls of about 30 seconds: while `complete` is false, call again with " +
      "`audit_id`, telling the user how far it is. Start with the counts; then, for a check the user cares about, list its photos with audit_id and `show` (uuid, filename; `has_more`, offset). A " +
      "shared file name is no proof of a duplicate: compare the pictures with lr_find_duplicates. When the user wants to keep a list, pass the uuids to lr_create_collection and lr_add_to_collection. An audit is kept " +
      "30 minutes after its last use, and a new one replaces it. Not while a session is open. Changes nothing. Not yet tried in Lightroom.",
    schema: auditArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof auditArgs>) => auditCatalog(ctx, a), args as z.infer<typeof auditArgs>),
  },
];
