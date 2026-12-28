// Issue #373 on a photo without people: the photo is left open with nothing written, and a removal removes nothing and says
// so. The part with people is parity\session\people.ts: it needs a photo of Jim's.

import { differingSettings } from "../../../params/index.js";
import type { Json } from "../../library-check.js";
import type { ParityCheck } from "../check.js";

const first = (j: Json): Json => (j["photos"] as Json[] | undefined)?.[0] ?? j;

export const check: ParityCheck = {
  title: "distracting people on a photo without any",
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
    await kit.step("find", async () => {
      const answer = await kit.call("lr_remove_people", { uuid, action: "find" });
      const settings_changed = await changed();
      return { checks: { "left open for the user": answer["status"] === "look_in_lightroom", "nothing written": Object.keys(settings_changed).length === 0 }, detail: { ...answer, settings_changed } };
    });
    await kit.step("remove without a yes", async () => {
      const answer = await kit.call("lr_remove_people", { uuid, action: "remove", protect: [] });
      const settings_changed = await changed();
      return { checks: { refused: Array.isArray(answer["failed"]) && answer["failed"].length === 1, "nothing written": Object.keys(settings_changed).length === 0 }, detail: { ...answer, settings_changed } };
    });
    await kit.step("remove", async () => {
      const answer = await kit.call("lr_remove_people", { uuid, action: "remove", confirm: true, protect: [] });
      const settings_changed = await changed();
      return { checks: { "says that nothing was removed": first(answer)["status"] === "nothing_removed", "nothing changed": Object.keys(settings_changed).length === 0 }, detail: { ...answer, settings_changed } };
    });
  },
};
