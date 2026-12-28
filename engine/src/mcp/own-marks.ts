// Which of a photo's marks LrC-AVG made in the cull that is under way (GitHub issue #419), from the write journal: flag,
// rating and label are three tools, and the second must not take the first one's mark for the user's. A cull is not a thing
// the tools know, so "the same cull" is: written with protection_mode skip_marked_photos, in this catalog, in the last
// CULL_HOURS. The plugin compares each with what the photo holds, so a mark the user changed since is the user's. A mark
// whose answer never came is not here: its photo is then left alone and listed, never overwritten.

import type { OwnMarks } from "../bridge/index.js";
import type { JournalMark, JournalOperation } from "../log/index.js";

/** [inference: the figure] a working day; long enough to go on with a cull after a restart. */
export const CULL_HOURS = 12;

export const sameCatalog = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();
const modeOf = (o: JournalOperation): unknown => (o.args as { protection_mode?: unknown } | null)?.protection_mode;

/** By photo, the marks to tell the plugin of. `operations`: oldest first. */
export function ownMarks(operations: readonly JournalOperation[], catalog: string | undefined, now: Date): Map<string, OwnMarks> {
  const last = new Map<string, { mark: JournalMark; ours: boolean }>();
  for (const o of operations.filter((x) => sameCatalog(x.catalog, catalog))) {
    const ours = modeOf(o) === "skip_marked_photos" && now.getTime() - Date.parse(o.at) <= CULL_HOURS * 3_600_000;
    for (const mark of o.commands.flatMap((c) => c.marks ?? [])) last.set(`${mark.uuid} ${mark.field}`, { mark, ours });
  }
  const out = new Map<string, OwnMarks>();
  for (const { mark, ours } of last.values()) {
    if (!ours || mark.after === undefined) continue;
    const text = mark.field === "label" && mark.after_text !== undefined ? { label_text: mark.after_text } : {};
    out.set(mark.uuid, { ...out.get(mark.uuid), [mark.field]: mark.after, ...text });
  }
  return out;
}
