// Which tool calls go into the write journal (log\write-journal.ts, GitHub issue #309 group 4), and what of them: `run`
// (tools-shared.ts) wraps every tool in recordWrites, and the bridge client tells observeCommand each command it sends.
// AsyncLocalStorage ties the two together, as call-context.ts does for the log, so no tool knows of the journal. Only a call that names
// its photos is recorded, and only once it sends a command that writes.

import { AsyncLocalStorage } from "node:async_hooks";
import type { CommandName, CommandObserver } from "../bridge/index.js";
import type { Failure, JournalWriter, WriteJournal } from "../log/index.js";
import { UNANSWERED } from "../sync/target.js";
import { toToolError } from "./errors.js";

/** The commands that change neither the catalog nor a file of the user's; any other counts as a write. */
const READS: ReadonlySet<CommandName> = new Set<CommandName>([
  "hello", "ping", "get_context", "get_settings", "export_preview", "thumbnail_preview", "select_photo", "get_selection", "search_photos", "list_collections",
  "list_keywords", "get_prefs", "hud_update", "hud_deck", "probe_write_gate", "list_metadata_presets", "get_metadata", "list_snapshots", "list_spots", "get_develop_range",
  "list_presets", "get_preset", "get_collection", "list_folders", "keyword_synonyms", "keyword_subtree", "get_plugin_metadata", "get_catalog_info", "get_publish_status",
  "audit_photos", "write_status", "hold_view", "release_view", "get_active_sources", "set_view_filter", "get_filmstrip",
]);

/** Reads that render, select or hold the view in Lightroom: sent again after a drop, they could run twice at once. */
const TOUCHES_VIEW: ReadonlySet<CommandName> = new Set<CommandName>(["hello", "ping", "export_preview", "thumbnail_preview", "select_photo", "hud_update", "hud_deck", "probe_write_gate", "get_develop_range", "hold_view", "release_view", "set_view_filter"]);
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

/** Runs a tool with its writes put down in the journal. */
export async function recordWrites<T extends { json: Fields }>(journal: WriteJournal | undefined, tool: string, args: unknown, now: () => Date, fn: () => Promise<T>): Promise<T> {
  const photos = journal ? photosOf(args) : [];
  if (!journal || photos.length === 0) return fn();
  const writer = journal.begin(tool, args, photos, now().toISOString());
  try {
    const out = await store.run(writer, fn);
    writer.end(now().toISOString(), told(out.json));
    return out;
  } catch (err) {
    const { code, details } = toToolError(err);
    writer.end(now().toISOString(), { error: code, ...told(details) });
    throw err;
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
      writer.answer(cmd, code !== undefined ? "failed" : "done", code);
    } else {
      const { code } = toToolError(err);
      writer.answer(cmd, UNANSWERED.has(code) ? "unanswered" : "failed", code);
    }
  };
};
