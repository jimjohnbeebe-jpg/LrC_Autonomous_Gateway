// The MCP definitions of issue #309 group 4: lr_audit_catalog (tools-audit.ts) and lr_get_write_status
// (tools-write-status.ts). Upstream's names: audit_catalog, get_operation_status
// [upstream claim: Automaat/lightroom-mcp@c1cda03 server/src/tool-contracts.ts].

import { z } from "zod";
import { AUDIT_CHECKS } from "../library/index.js";
import type { ToolDef } from "./defs-shared.js";
import { DEFAULT_SHOWN, MAX_SHOWN, auditCatalog } from "./tools-audit.js";
import { DEFAULT_LISTED, MAX_LISTED, getWriteStatus } from "./tools-write-status.js";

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

const statusArgs = z
  .object({
    operation_id: z.string().min(1).optional().describe("one call of the list: its photos by uuid and its arguments"),
    limit: z.number().int().min(1).max(MAX_LISTED).optional().describe(`without operation_id: how many calls to list, 1-${MAX_LISTED} (default ${DEFAULT_LISTED})`),
  })
  .refine((a) => a.operation_id === undefined || a.limit === undefined, "limit is for the list: leave out limit or operation_id");

export const AUDIT_DEFS: ToolDef[] = [
  {
    name: "lr_audit_catalog",
    groups: ["library"],
    title: "Look through the whole catalog for problems",
    description:
      "Look through every photo of the open catalog. `checks` gives a count for each: offline_original (the file is not where Lightroom expects it, for example an unplugged drive), " +
      "missing_smart_preview, ai_masks (AI masks that failed or have no result yet), duplicate_name (photos sharing a file name; virtual copies do not count), missing_rights (neither a copyright " +
      "notice nor usage terms), unpublished_edits (edited since last published), and only when asked for missing_alt_text and gps (has a position; useful before sharing). `found` is how many photos; " +
      "`not_checked` how many it could say nothing about: found 0 means none only when not_checked is 0. A large catalog takes several calls of about 30 seconds: while `complete` is false, call again with " +
      "`audit_id`, telling the user how far it is. Start with the counts; then, for a check the user cares about, list its photos with audit_id and `show` (uuid, filename, the `path` Lightroom expects for offline_original and duplicate_name; `folders`: how many of all found are in each folder; `has_more`, offset). A " +
      "shared file name is no proof of a duplicate: compare the pictures with lr_find_duplicates. When the user wants to keep a list, pass the uuids to lr_create_collection and lr_add_to_collection. An audit is kept " +
      "30 minutes after its last use, and a new one replaces it. Not while a session is open. Changes nothing.",
    schema: auditArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call((ctx, a: z.infer<typeof auditArgs>) => auditCatalog(ctx, a), args as z.infer<typeof auditArgs>),
  },
  {
    name: "lr_get_write_status",
    groups: ["core"],
    title: "What Lightroom is doing, and what a batch got done",
    description:
      "What Lightroom is doing now, and how the latest calls that wrote to photos named by uuid went, also after a timeout, a lost connection or a restarted client. Without arguments the latest calls, newest first, each with `tool`, " +
      "`state` (running, finished, partial: it ended in order with photos `not_started`, so the batch is not complete, stopped by an `error`, or interrupted: it was cut off) and `counts`. With operation_id its photos: `done` (nothing Lightroom or the tool answered speaks against it), `failed` with the code, " +
      "`check` with `why` (in doubt), `not_started`, `passed_over` (it kept the marks it had: a protection_mode, or lr_undo_marks), and `no_write` (the call had nothing to write for it). To go on with a partial, stopped or interrupted call: look at each photo under `check` first " +
      "(lr_get_metadata, lr_list_snapshots, lr_get_preview), then, once the user agrees, call the same `tool` with the same `args` but only the `not_started` photos, and those of `check` that turn out unwritten. " +
      "Never repeat the whole call: turning, copies and exports would be done twice. Edit sessions (lr_step), imports and keyword or collection changes without uuids are not listed. The last " +
      "calls are kept on this computer. `now`: `lightroom` (connected, not_answering: busy or a dialog is open there, not_connected, used_by_another_app), the Lightroom commands `running` with `seconds`, " +
      "the tool `calls` still running or with a result_waiting (fetch it with the same call again), and `engine_changed` when LrC-AVG was updated and this app still runs the old one: tell the user its `note`. " +
      "Use it when the user asks what is taking so long: it does not wait for a running call, nor lose its result. Changes nothing.",
    schema: statusArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.call(getWriteStatus, args as z.infer<typeof statusArgs>),
  },
];
