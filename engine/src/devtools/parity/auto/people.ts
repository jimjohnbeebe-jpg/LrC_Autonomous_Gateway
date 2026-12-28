// Issue #373 on a photo without people: nothing without a yes; then a removal that removes nothing, says so, and leaves
// Lightroom working: it still renders, at once and half a minute later, and its memory does not grow. A run before froze
// Lightroom (People.lua header), so this check goes last in a round, and stops at the first sign of trouble. The part with
// people is parity\session\people.ts: it needs a photo of Jim's.

import { differingSettings } from "../../../params/index.js";
import type { Json } from "../../library-check.js";
import { lightroomMemory } from "../../lightroom-memory.js";
import type { Kit, ParityCheck } from "../check.js";

const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;
const LATER_MS = 30_000;
/** More growth than this is not a render's own [inference]. */
const MOST_GROWTH_MB = 2000;

/** Lightroom renders the photo, and holds no more memory than before; throws when not, so that nothing more is asked of it. */
export async function stillWorks(kit: Kit, uuid: string, name: string, before: number | null): Promise<void> {
  let works = false;
  await kit.step(name, async () => {
    const started = performance.now();
    const { jpeg } = await kit.previews.render({ longEdge: 1024, quality: 75, photoUuid: uuid });
    const now = await lightroomMemory();
    const small = before === null || now === null || now - before < MOST_GROWTH_MB;
    works = jpeg.length > 0 && small;
    return { checks: { "it renders": jpeg.length > 0, "its memory did not grow": small }, detail: { render_ms: Math.round(performance.now() - started), memory_mb: { before, now } } };
  });
  if (!works) throw new Error("Lightroom does not work as before: restart it before anything else is run");
}

export const check: ParityCheck = {
  title: "distracting people on a photo without any, and Lightroom works on after it",
  issues: [373],
  run: async (kit) => {
    const uuid = (await kit.photos(["20260906-_OZ80005.NEF"]))[0]!.uuid;
    const settings = async () => (await kit.client.request("get_settings", { photo_uuid: uuid })).settings;
    await kit.client.request("select_photo", { uuid, in_develop: true }, { timeoutMs: 60_000 }); // Lightroom fills in a new photo's white balance
    const before = await settings();
    /** The settings that changed, by value: as text, equal tables can differ, since Lua lists their keys in no fixed order. */
    const changed = async () => {
      const now = await settings();
      return Object.fromEntries(differingSettings(before, now).map((k) => [k, { was: before[k] ?? null, is: now[k] ?? null }]));
    };
    const memory = await lightroomMemory();
    await stillWorks(kit, uuid, "a render before anything", memory);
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
    if (!recovered) throw new Error("the removal did not end cleanly: restart Lightroom before anything else is run");
    await stillWorks(kit, uuid, "a render right after", memory);
    await new Promise((resolve) => setTimeout(resolve, LATER_MS));
    await stillWorks(kit, uuid, "a render half a minute later", memory);
    await kit.step("the photo is as before", async () => {
      const settings_changed = await changed();
      return { checks: { "nothing changed": Object.keys(settings_changed).length === 0 }, detail: { settings_changed } };
    });
  },
};
