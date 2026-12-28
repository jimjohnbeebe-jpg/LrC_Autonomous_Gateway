// What lr_undo_marks asks the plugin to put back (GitHub issue #418), from the write journal: for each photo and kind of mark
// the calls to undo touched, the value they left and the one the photo held before them. Pure; tools-undo-marks.ts sends it.
//
// Several calls are undone as one: from the last write back to the first, as long as each found what the one before it had
// left. Where one did not, the user had changed the mark in between, and the plan stops there: that is the value to go back to.

import type { UndoMark } from "../bridge/index.js";
import type { JournalMark, JournalOperation } from "../log/index.js";

export type Unknown = { uuid: string; why: string };
export type UndoPlan = { photos: Map<string, UndoMark[]>; unknown: Unknown[] };

const same = (a: JournalMark["before"] | undefined, aText: string | undefined, b: JournalMark["before"] | undefined, bText: string | undefined): boolean =>
  a === b && (aText === undefined || bText === undefined || aText === bText);

/** The writes to one mark, oldest first, as one step back; null when nothing is to be put back. */
function stepBack(writes: readonly JournalMark[]): UndoMark | string | null {
  const last = writes.at(-1) as JournalMark;
  if (last.after === undefined) return `Lightroom did not say what its ${last.field} was after the write, so it was left as it is; before, it was ${String(last.before_text || last.before)}.`;
  let first = last;
  for (const w of writes.slice(0, -1).reverse()) {
    if (!same(w.after, w.after_text, first.before, first.before_text)) break;
    first = w;
  }
  if (same(first.before, first.before_text, last.after, last.after_text)) return null;
  if (first.before === "white" && !first.before_text) return "Its label had a text that Lightroom did not give, so it was left as it is.";
  return {
    field: last.field,
    left: last.after,
    ...(last.after_text !== undefined ? { left_text: last.after_text } : {}),
    to: first.before,
    ...(first.before_text !== undefined ? { to_text: first.before_text } : {}),
  };
}

/** `operations`: the calls to undo, oldest first. `only`: these photos alone. */
export function planUndo(operations: readonly JournalOperation[], only?: ReadonlySet<string>): UndoPlan {
  const [byMark, photos, unknown] = [new Map<string, JournalMark[]>(), new Map<string, UndoMark[]>(), new Map<string, Unknown>()];
  const wanted = (uuid: string): boolean => only === undefined || only.has(uuid);
  for (const c of operations.flatMap((o) => o.commands)) {
    for (const m of c.marks ?? []) byMark.set(`${m.uuid} ${m.field}`, [...(byMark.get(`${m.uuid} ${m.field}`) ?? []), m]);
    // A command the plugin later said it did (lr_get_write_status) has no values either.
    if (c.state === "sent" || c.state === "unanswered" || (c.state === "done" && c.marks === undefined && c.late === true)) {
      for (const uuid of c.photos) unknown.set(uuid, { uuid, why: `Lightroom never answered ${c.name}, so its value before is not known: look at the photo.` });
    }
  }
  for (const writes of byMark.values()) {
    const { uuid } = writes[0] as JournalMark;
    const step = stepBack(writes);
    if (typeof step === "string") unknown.set(uuid, { uuid, why: step });
    else if (step) photos.set(uuid, [...(photos.get(uuid) ?? []), step]);
  }
  return { photos: new Map([...photos].filter(([uuid]) => wanted(uuid))), unknown: [...unknown.values()].filter((u) => wanted(u.uuid)) };
}
