// The marks of photos in a stand-in of the plugin (Library.lua, Metadata.lua, Marks.lua, MarksUndo.lua), for the tests of
// issues #418 and #419. The Lua side is plugin\spec\Marks_spec.lua and MarksUndo_spec.lua.

import type { FakePlugin } from "./fake-plugin.js";

export type Held = { rating: number; flag: number; label: string; label_text: string };
type Json = Record<string, unknown>;
type Field = "rating" | "flag" | "label";
const EMPTY = { rating: 0, flag: 0, label: "none" } as const;
const COLOURS = ["red", "yellow", "green", "blue", "purple"];
const TEXTS = new Map(COLOURS.map((c) => [c, c[0]!.toUpperCase() + c.slice(1)]));

/** A label by its text, as the panel sets it: a text that names no colour reads "white". */
export function labelled(text: string): Pick<Held, "label" | "label_text"> {
  return { label: text === "" ? "none" : ([...TEXTS].find(([, t]) => t === text)?.[0] ?? "white"), label_text: text };
}

export function installMarks(plugin: FakePlugin, uuids: string[], catalog: () => string): { held: Map<string, Held>; silent: Set<string> } {
  const held = new Map(uuids.map((u) => [u, { rating: 0, flag: 0, ...labelled("") }]));
  const silent = new Set<string>();
  const of = (p: Json): Held => held.get(p["photo_uuid"] as string)!;
  const put = (h: Held, field: Field, value: unknown, text?: string): void => {
    if (field === "label") Object.assign(h, labelled(text ? text : (TEXTS.get(value as string) ?? "")));
    else h[field] = value as number;
  };
  const texts = (field: Field, before: Held, after: Held): Json => (field === "label" ? { before_text: before.label_text, after_text: after.label_text } : {});
  const write = (p: Json, field: Field, value: unknown, marked: (h: Held) => Json | null = () => null) => {
    if (silent.has(p["photo_uuid"] as string)) return "silent" as const;
    const h = of(p);
    const before = { ...h };
    const kept = marked(h);
    if (!kept) put(h, field, value);
    return { ok: true as const, payload: { uuid: p["photo_uuid"], filename: `${String(p["photo_uuid"])}.NEF`, before: before[field], after: h[field], ...texts(field, before, h), ...kept } };
  };
  plugin.handlers.set("set_rating", (p) => write(p, "rating", p["rating"]));
  plugin.handlers.set("set_flag", (p) => write(p, "flag", p["flag"]));
  plugin.handlers.set("set_color_label", (p) => write(p, "label", p["label"]));
  plugin.handlers.set("fill_mark", (p) => write(p, p["field"] as Field, p["value"], (h) => (h[p["field"] as Field] !== EMPTY[p["field"] as Field] ? { status: "already_marked" } : null)));
  plugin.handlers.set("mark_unmarked", (p) =>
    write(p, p["field"] as Field, p["value"], (h) => {
      const own = (p["own"] ?? {}) as Partial<Held>;
      const theirs = (["rating", "flag", "label"] as const).some((k) => h[k] !== EMPTY[k] && !(own[k] === h[k] && (k !== "label" || own.label_text === undefined || own.label_text === h.label_text)));
      return theirs ? { status: "already_marked", marks: { rating: h.rating, flag: h.flag, label: h.label } } : null;
    }),
  );
  plugin.handlers.set("undo_marks", (p) => {
    if (p["catalog"] !== catalog()) return { ok: false, error: { code: "wrong_catalog", message: `the catalog open in Lightroom is ${catalog()}`, recoverable: false } };
    const h = of(p);
    const rows = (p["marks"] as Json[]).map((m) => {
      const field = m["field"] as Field;
      const before = { ...h };
      const is = (value: unknown, text: unknown): boolean => h[field] === value && (field !== "label" || text === undefined || text === h.label_text);
      const status = is(m["to"], m["to_text"]) ? "already" : is(m["left"], m["left_text"]) ? "restored" : "changed_since";
      if (status === "restored") put(h, field, m["to"], m["to_text"] as string | undefined);
      return { field, status, before: before[field], after: h[field], ...texts(field, before, h) };
    });
    return { ok: true, payload: { uuid: p["photo_uuid"], filename: "x.NEF", marks: rows, ...(rows.every((r) => r.status === "changed_since") ? { status: "already_marked" } : {}) } };
  });
  plugin.handlers.set("get_metadata", (p) => ({ ok: true, payload: { uuid: p["photo_uuid"], filename: "x.NEF", rating: of(p).rating, flag: of(p).flag, label: of(p).label } }));
  plugin.handlers.set("write_status", () => ({ ok: true, payload: { commands: [] } }));
  return { held, silent };
}
