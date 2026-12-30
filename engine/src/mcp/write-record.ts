// Which tool calls go into the write journal (log\write-journal.ts, GitHub issue #309 group 4), and what of them: `run`
// (tools-shared.ts) wraps every tool in recordWrites, and the bridge client tells observeCommand each command it sends.
// AsyncLocalStorage ties the two together, as call-context.ts does for the log, so no tool knows of the journal. Only a call that names
// its photos is recorded, and only once it sends a command that writes.

import { AsyncLocalStorage } from "node:async_hooks";
import type { CommandName, CommandObserver } from "../bridge/index.js";
import type { Failure, JournalMark, JournalWriter, WriteJournal } from "../log/index.js";
import { UNANSWERED } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";

/** The commands that change neither the catalog nor a file of the user's; any other counts as a write. */
export const READS: ReadonlySet<CommandName> = new Set<CommandName>([
  "hello", "ping", "get_context", "get_settings", "export_preview", "thumbnail_preview", "select_photo", "get_selection", "search_photos", "list_collections",
  "list_keywords", "get_prefs", "hud_update", "hud_deck", "probe_write_gate", "list_metadata_presets", "get_metadata", "list_snapshots", "list_spots", "get_develop_range",
  "list_presets", "get_preset", "get_collection", "list_folders", "keyword_synonyms", "keyword_subtree", "get_plugin_metadata", "get_catalog_info", "get_publish_status", "publish_info",
  "audit_photos", "write_status", "hold_view", "release_view", "get_active_sources", "ai_status", "catalog_guard", "show_photos", "set_view_filter", "get_filmstrip", "edit_in_info",
]);

/** Reads that render, select or hold the view in Lightroom: sent again after a drop, they could run twice at once. */
const TOUCHES_VIEW: ReadonlySet<CommandName> = new Set<CommandName>(["hello", "ping", "export_preview", "thumbnail_preview", "select_photo", "show_photos", "hud_update", "hud_deck", "probe_write_gate", "get_develop_range", "hold_view", "release_view", "set_view_filter"]);
/** Whether a command the bridge dropped may be sent once more (bridge\retrying-client.ts, issue #325). */
export const retryableRead = (name: CommandName): boolean => READS.has(name) && !TOUCHES_VIEW.has(name);

const store = new AsyncLocalStorage<JournalWriter>();

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields => (v !== null && typeof v === "object" ? (v as Fields) : {});
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The photos a tool's arguments name: uuids, uuid, items (lr_set_develop_settings) or targets (lr_sync_series). */
export function photosOf(args: unknown): string[] {
  const a = fields(args);
  const items = Array.isArray(a["items"]) ? strings(a["items"].map((i) => fields(i)["uuid"])) : [];
  return [...new Set([...strings(a["uuids"]), ...strings([a["uuid"]]), ...items, ...strings(fields(a["targets"])["uuids"])])];
}

/** The `status` words, of a command or of a tool's photo, that say the photo is as asked. Any other word counts as not done, a new one too. */
const AS_ASKED = new Set(["applied", "amount_changed", "unchanged", "set", "reset", "changed", "deleted", "removed", "copied", "imported", "already", "created", "updated", "started", "sent", "done"]);

/** What an answer without an error still says went wrong, as a code: the write gate raised, the write was not tried, or its `status`. */
export function problemOf(answer: unknown): string | undefined {
  const { write_error, refused, status, code } = fields(answer);
  if (write_error !== undefined) return "WRITE_FAILED";
  if (typeof refused === "string") return refused.toUpperCase();
  if (typeof status !== "string" || AS_ASKED.has(status)) return undefined;
  return (typeof code === "string" ? code : status).toUpperCase();
}

/** Lists of bare uuids in a tool's answer that say the photo was not changed as asked. */
const LISTS = ["not_found", "missing", "not_removed", "not_taken"] as const;

/** The photos a tool's own answer, or its error's details, lists as failed and as not reached. */
function told(answer: unknown): { failed: Failure[]; not_started: string[] } {
  const a = fields(answer);
  const rows = (key: string): Fields[] => (Array.isArray(a[key]) ? a[key].map(fields) : []);
  const failed = [
    ...[...rows("failed"), ...rows("skipped")].map((f) => ({ uuid: f["uuid"] ?? f["item"], code: String(f["code"] ?? "FAILED") })),
    ...rows("photos").map((p) => ({ uuid: p["uuid"], code: problemOf(p) })),
    ...LISTS.flatMap((key) => strings(a[key]).map((uuid) => ({ uuid, code: key.toUpperCase() }))),
  ].filter((f): f is Failure => typeof f.uuid === "string" && f.code !== undefined);
  return { failed, not_started: [...strings(a["not_yet"]), ...strings(a["not_sent"]), ...strings(a["not_started"])] };
}

/** The tools whose answer gives the call's `operation_id`, for lr_undo_marks (issue #418). */
const MARK_TOOLS = new Set(["lr_set_rating", "lr_set_flag", "lr_set_color_label", "lr_undo_marks"]);
/** The commands that write marks, by the field each answers about; "field" where the payload names it. */
const MARK_COMMANDS: Partial<Record<CommandName, "field" | JournalMark["field"]>> = { set_rating: "rating", set_flag: "flag", set_color_label: "label", fill_mark: "field", mark_unmarked: "field" };

/** What the command asked the mark to be. */
function askedOf(p: Fields, field: unknown): unknown {
  const mine = Array.isArray(p["marks"]) ? p["marks"].map(fields).find((m) => m["field"] === field) : undefined;
  return mine ? mine["to"] : (p["value"] ?? p[field as string]);
}

/**
 * The marks a command wrote. `after` is what it asked for: where the read-back differs, the user changed the mark right after,
 * and lr_undo_marks then keeps it. After a `write_error` the read-back alone is no proof of a write: another value is the user's
 * and is not put down; the value asked for is, without `after`, so that lr_undo_marks lists the photo and leaves it.
 */
export function marksOf(name: CommandName, payload: unknown, answer: unknown): JournalMark[] {
  const [p, a] = [fields(payload), fields(answer)];
  const rows = name === "undo_marks" && Array.isArray(a["marks"]) ? a["marks"].map(fields).filter((m) => m["status"] === "restored") : [{ ...a, field: MARK_COMMANDS[name] === "field" ? p["field"] : MARK_COMMANDS[name] }];
  return rows
    .filter((m) => m["field"] !== undefined && m["before"] !== undefined && a["status"] !== "already_marked")
    .filter((m) => m["before"] !== m["after"] || m["before_text"] !== m["after_text"])
    .flatMap((m) => {
      const mark = { uuid: a["uuid"] ?? p["photo_uuid"], field: m["field"], before: m["before"], ...(m["before_text"] !== undefined ? { before_text: m["before_text"] } : {}) } as JournalMark;
      if (m["after"] === undefined) return [mark];
      const asked = askedOf(p, m["field"]);
      const held = m["after"] === asked;
      if (a["write_error"] !== undefined) return held ? [mark] : [];
      return [{ ...mark, after: asked as JournalMark["before"], ...(held && typeof m["after_text"] === "string" ? { after_text: m["after_text"] } : {}) }];
    });
}

/** Runs a tool with its writes put down in the journal; `catalog` gives the open catalog's file. */
export async function recordWrites<T extends { json: Fields }>(journal: WriteJournal | undefined, tool: string, args: unknown, now: () => Date, fn: () => Promise<T>, catalog?: () => string | undefined): Promise<T> {
  const photos = journal ? photosOf(args) : [];
  if (!journal || (photos.length === 0 && tool !== "lr_undo_marks")) return fn();
  const writer = journal.begin(tool, args, photos, now().toISOString(), catalog);
  const id = (): Fields => (MARK_TOOLS.has(tool) && writer.written ? { operation_id: writer.op } : {});
  try {
    const out = await store.run(writer, fn);
    writer.end(now().toISOString(), told(out.json));
    return { ...out, json: { ...id(), ...out.json } };
  } catch (err) {
    const e = toToolError(err);
    writer.end(now().toISOString(), { error: e.code, ...told(e.details) });
    throw MARK_TOOLS.has(tool) && writer.written ? new ToolError(e.code, e.message, e.recoverable, { ...id(), ...fields(e.details) }) : err;
  }
}

/** Told of every command before it is sent; answers what to call with its result, or nothing for a command not recorded. */
export const observeCommand: CommandObserver = (cmd, name, payload) => {
  const writer = store.getStore();
  const p = fields(payload);
  if (!writer || READS.has(name) || (name === "smart_preview" && p["action"] === "status")) return undefined;
  writer.sent(cmd, name, [...new Set([...strings([p["photo_uuid"], p["target_uuid"]]), ...strings(p["uuids"]), ...strings(p["photo_uuids"])])]);
  return (result, err) => {
    if (err === undefined) {
      const code = problemOf(result);
      writer.answer(cmd, code !== undefined ? "failed" : "done", code, marksOf(name, payload, result));
    } else {
      const { code } = toToolError(err);
      writer.answer(cmd, UNANSWERED.has(code) ? "unanswered" : "failed", code);
    }
  };
};
