// Issue #373 on a photo without people: nothing without a yes; then a removal that removes nothing, says so, and leaves
// Lightroom working: it still renders, at once and half a minute later, and its memory does not keep growing. A run before froze
// Lightroom (People.lua header), so this check goes last in a round, and stops at the first sign of trouble. The part with
// people is parity\session\people.ts: it needs a photo of Jim's.

import type { Json } from "../../library-check.js";
import { lightroomMemory } from "../../lightroom-memory.js";
import { changedSettings, firstChange, settledSettings } from "../../photo-settings.js";
import { RestartNeeded, type Kit, type ParityCheck } from "../check.js";

const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;
const LATER_MS = 30_000;
/**
 * How much more private memory Lightroom may hold: right after a detection than before it, and half a minute later than right
 * after. In the run that worked it was 2.3 GB, then nothing [handle: docs\reports\phase11\PEOPLE-373.md "Run 3"]; twice the
 * first, and room for a render in the second [inference].
 */
const MOST_MB = { detection: 5000, afterwards: 1000 } as const;
type Since = { mb: number | null; most: number };

/** Lightroom renders the photo, and its memory has grown by no more than `since` allows; throws when not, so that nothing more is asked of it. Returns the memory it holds. */
async function stillWorks(kit: Kit, uuid: string, name: string, since: Since | null): Promise<number | null> {
  let works = false;
  let now: number | null = null;
  await kit.step(name, async () => {
    const started = performance.now();
    const { jpeg } = await kit.previews.render({ longEdge: 1024, quality: 75, photoUuid: uuid });
    const render_ms = Math.round(performance.now() - started);
    now = await lightroomMemory();
    const read = now !== null && (since === null || since.mb !== null);
    const small = since === null || since.mb === null || now === null || now - since.mb < since.most;
    works = jpeg.length > 0 && small;
    return { checks: { "it renders": jpeg.length > 0, "its memory was read": read, "its memory did not keep growing": small }, detail: { render_ms, private_memory_mb: { before: since?.mb ?? null, now, most_growth: since?.most ?? null } } };
  });
  if (!works) throw new RestartNeeded("Lightroom does not work as before: restart it before anything else is run");
  return now;
}

/** Right after a removal and half a minute later; `before`: what beforeRemoval gave. */
export async function worksOn(kit: Kit, uuid: string, before: number | null): Promise<void> {
  const after = await stillWorks(kit, uuid, "a render right after", { mb: before, most: MOST_MB.detection });
  await new Promise((resolve) => setTimeout(resolve, LATER_MS));
  await stillWorks(kit, uuid, "a render half a minute later", { mb: after, most: MOST_MB.afterwards });
}
/** The memory after a first render, which takes some gigabytes of its own. */
export const beforeRemoval = (kit: Kit, uuid: string): Promise<number | null> => stillWorks(kit, uuid, "a render before anything", null);

export const check: ParityCheck = {
  title: "distracting people on a photo without any, and Lightroom works on after it",
  issues: [373],
  run: async (kit) => {
    const uuid = (await kit.photos(["20260906-_OZ80005.NEF"]))[0]!.uuid;
    await firstChange(kit.client, uuid); // a photo just imported is still being filled in
    const before = await settledSettings(kit.client, uuid);
    const changed = async () => changedSettings(before, await settledSettings(kit.client, uuid));
    const memory = await beforeRemoval(kit, uuid);
    await kit.step("no removal without a yes", async () => {
      const answer = await kit.call("lr_remove_people", { uuid, protect: [] });
      const settings_changed = await changed();
      return { checks: { refused: Array.isArray(answer["failed"]) && answer["failed"].length === 1, "nothing written": Object.keys(settings_changed).length === 0 }, detail: { ...answer, settings_changed } };
    });
    let recovered = false;
    await kit.step("a removal that finds nobody", async () => {
      const answer = await kit.call("lr_remove_people", { uuid, confirm: true, protect: [] });
      recovered = first(answer)["status"] === "nothing_removed" && first(answer)["restart_lightroom"] === undefined;
      return { checks: { "says that nothing was removed": first(answer)["status"] === "nothing_removed", "the Remove tool closed and Lightroom answers": recovered }, detail: answer };
    });
    if (!recovered) throw new RestartNeeded("the removal did not end cleanly: restart Lightroom before anything else is run");
    await worksOn(kit, uuid, memory);
    await kit.step("the photo is as before", async () => {
      const settings_changed = await changed();
      return { checks: { "nothing changed": Object.keys(settings_changed).length === 0 }, detail: { settings_changed } };
    });
  },
};
